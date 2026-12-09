import Coingecko from '@coingecko/coingecko-typescript';

export const PRICE_AND_POOL_TTL_MS = 60_000;
export const INFO_AND_OHLCV_TTL_MS = 300_000;

export class CoinGeckoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoinGeckoConfigError';
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

const ttlCache = new Map<string, CacheEntry<unknown>>();
let cachedClient: Coingecko | null = null;
let cachedClientKeyFingerprint: string | null = null;
let testClientOverride: Coingecko | null = null;

/**
 * Allows unit tests to inject a stubbed CoinGecko SDK client (or clear with null).
 */
export function setCoinGeckoClientOverride(client: Coingecko | null): void {
  testClientOverride = client;
}

function getEnvConfig(): {
  environment: 'pro' | 'demo';
  proAPIKey?: string;
  demoAPIKey?: string;
  fingerprint: string;
} {
  const envMode = (process.env['COINGECKO_ENV'] ?? 'pro').trim().toLowerCase();
  const proKey = process.env['COINGECKO_PRO_API_KEY']?.trim();
  const demoKey = process.env['COINGECKO_DEMO_API_KEY']?.trim();

  if (envMode === 'demo') {
    const key = demoKey || proKey;
    if (!key) {
      throw new CoinGeckoConfigError(
        'Missing COINGECKO_DEMO_API_KEY or COINGECKO_PRO_API_KEY in environment for demo mode.',
      );
    }
    return {
      environment: 'demo',
      demoAPIKey: key,
      fingerprint: `demo:${key.slice(0, 6)}:${key.length}`,
    };
  }

  if (!proKey) {
    throw new CoinGeckoConfigError(
      'Missing COINGECKO_PRO_API_KEY in environment. Add it to .env before calling CoinGecko.',
    );
  }

  return {
    environment: 'pro',
    proAPIKey: proKey,
    fingerprint: `pro:${proKey.slice(0, 6)}:${proKey.length}`,
  };
}

/**
 * Returns a reusable @coingecko/coingecko-typescript client configured from env vars.
 */
export function getCoinGeckoClient(): Coingecko {
  if (testClientOverride) {
    return testClientOverride;
  }
  const cfg = getEnvConfig();
  if (cachedClient && cachedClientKeyFingerprint === cfg.fingerprint) {
    return cachedClient;
  }

  cachedClient = new Coingecko({
    proAPIKey: cfg.proAPIKey,
    demoAPIKey: cfg.demoAPIKey,
    environment: cfg.environment,
    maxRetries: 2,
  });
  cachedClientKeyFingerprint = cfg.fingerprint;
  return cachedClient;
}

/**
 * Executes an async loader backed by an in-memory TTL cache.
 * Never caches failed calls.
 */
export async function withCoinGeckoCache<T>(
  cacheKey: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<{ result: T; cacheHit: boolean }> {
  const now = Date.now();
  const existing = ttlCache.get(cacheKey);
  if (existing && existing.expiresAtMs > now) {
    return { result: existing.value as T, cacheHit: true };
  }

  const result = await loader();
  if (ttlMs > 0) {
    ttlCache.set(cacheKey, {
      value: result,
      expiresAtMs: now + ttlMs,
    });
  }
  return { result, cacheHit: false };
}

export function clearCoinGeckoCache(): void {
  ttlCache.clear();
}

export function getCoinGeckoCacheSize(): number {
  const now = Date.now();
  for (const [key, entry] of ttlCache.entries()) {
    if (entry.expiresAtMs <= now) {
      ttlCache.delete(key);
    }
  }
  return ttlCache.size;
}
