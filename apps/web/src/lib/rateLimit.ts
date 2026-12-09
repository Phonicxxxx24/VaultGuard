import { NextResponse } from 'next/server';

const DEFAULT_WINDOW_MS = 60_000;

interface RateLimitBucketEntry {
  count: number;
  resetAtMs: number;
}

export interface TrustProxyConfig {
  enabled: boolean;
  trustedHops: number;
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterMs: number;
  ip: string;
}

export class WebIpRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucketEntry>();

  public consume(
    bucket: string,
    ip: string,
    maxRequests: number,
    windowMs = DEFAULT_WINDOW_MS,
  ): RateLimitConsumeResult {
    const now = Date.now();
    if (this.buckets.size > 1000) {
      for (const [k, v] of this.buckets.entries()) {
        if (v.resetAtMs <= now) {
          this.buckets.delete(k);
        }
      }
    }

    const key = `${bucket}:${ip}`;
    const existing = this.buckets.get(key);
    const active =
      existing && existing.resetAtMs > now
        ? existing
        : {
            count: 0,
            resetAtMs: now + windowMs,
          };

    if (active.count >= maxRequests) {
      this.buckets.set(key, active);
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        retryAfterMs: Math.max(250, active.resetAtMs - now),
        ip,
      };
    }

    active.count += 1;
    this.buckets.set(key, active);
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - active.count),
      retryAfterMs: 0,
      ip,
    };
  }

  public reset(): void {
    this.buckets.clear();
  }
}

const globalForRateLimit = globalThis as unknown as {
  __vaultguardWebRateLimiter?: WebIpRateLimiter;
};

export function getWebIpRateLimiter(): WebIpRateLimiter {
  if (!globalForRateLimit.__vaultguardWebRateLimiter) {
    globalForRateLimit.__vaultguardWebRateLimiter = new WebIpRateLimiter();
  }
  return globalForRateLimit.__vaultguardWebRateLimiter;
}

/**
 * Parses TRUST_PROXY env var (`false`, `true`, `1`, `2`, ...).
 */
export function parseTrustProxyConfig(raw = process.env['TRUST_PROXY']): TrustProxyConfig {
  const val = raw?.trim().toLowerCase() ?? '';
  if (!val || val === 'false' || val === '0' || val === 'no' || val === 'off') {
    return { enabled: false, trustedHops: 0 };
  }
  if (val === 'true' || val === 'yes' || val === 'on') {
    return { enabled: true, trustedHops: 1 };
  }
  const parsed = Number.parseInt(val, 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return { enabled: true, trustedHops: Math.min(10, parsed) };
  }
  return { enabled: false, trustedHops: 0 };
}

/**
 * Resolves the caller IP safely:
 * - Ignores X-Forwarded-For unless TRUST_PROXY is enabled (prevents header spoofing).
 * - When TRUST_PROXY is enabled, reads rightmost N trusted hops appended by the proxy.
 */
export function getClientIpFromRequest(request: Request): string {
  const trustProxy = parseTrustProxyConfig();
  if (!trustProxy.enabled) {
    return 'direct-client';
  }

  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const ips = forwardedFor
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (ips.length > 0) {
      const idx = Math.max(0, ips.length - trustProxy.trustedHops);
      return ips[idx]!;
    }
  }

  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }
  return 'unknown';
}

function resolveLimitForBucket(bucket: string, defaultMaxPerMin: number): number {
  const envKey = bucket.startsWith('write:')
    ? 'WEB_RATE_LIMIT_WRITE_MAX'
    : 'WEB_RATE_LIMIT_READ_MAX';
  const raw = process.env[envKey]?.trim() || process.env['WEB_RATE_LIMIT_MAX']?.trim();
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100_000) {
      return parsed;
    }
  }
  return defaultMaxPerMin;
}

export function enforceWebRateLimit(
  request: Request,
  bucket: string,
  defaultMaxPerMin: number,
  extraFields: Record<string, unknown> = {},
): NextResponse | null {
  const ip = getClientIpFromRequest(request);
  const limit = resolveLimitForBucket(bucket, defaultMaxPerMin);
  const result = getWebIpRateLimiter().consume(bucket, ip, limit, DEFAULT_WINDOW_MS);

  if (result.allowed) {
    return null;
  }

  const retryAfterSec = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  return NextResponse.json(
    {
      status: 'ERROR',
      code: 'RATE_LIMITED',
      retryAfterMs: result.retryAfterMs,
      error: `Rate limit exceeded (${limit} requests/min per IP). Retry in ${retryAfterSec}s.`,
      ...extraFields,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}
