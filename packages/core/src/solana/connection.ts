import { Connection, Keypair, PublicKey, type Commitment } from '@solana/web3.js';
import bs58 from 'bs58';
import type { OperatingMode } from '../types';

export const DEFAULT_DEVNET_RPC_URL = 'https://api.devnet.solana.com';
export const DEFAULT_MAINNET_RPC_URL = 'https://api.mainnet-beta.solana.com';
export const SQUADS_DEVNET_APP_URL = 'https://backup.app.squads.so';

export const SOLANA_RPC_MAX_CONCURRENT = 2;
export const SOLANA_RPC_MIN_SPACING_MS = 200;
export const SOLANA_RPC_MAX_429_RETRIES = 4;
export const SOLANA_RPC_BASE_BACKOFF_MS = 500;
export const SOLANA_RPC_MAX_RETRY_DELAY_MS = 30_000;

export class SolanaConfigError extends Error {
  public readonly code: string;

  constructor(message: string, code = 'INVALID_SOLANA_ADDRESS') {
    super(message);
    this.name = 'SolanaConfigError';
    this.code = code;
  }
}

export class SolanaRpcUnavailableError extends Error {
  public readonly endpoint: string;
  public readonly retryAfterMs: number;
  public readonly statusCode?: number;

  constructor(
    endpoint: string,
    message: string,
    retryAfterMs = 15_000,
    statusCode?: number,
  ) {
    super(message);
    this.name = 'SolanaRpcUnavailableError';
    this.endpoint = endpoint;
    this.retryAfterMs = retryAfterMs;
    this.statusCode = statusCode;
  }
}

export interface RpcRateLimiterOptions {
  maxConcurrent?: number;
  minSpacingMs?: number;
  nowFn?: () => number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parses HTTP Retry-After header (delta-seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), SOLANA_RPC_MAX_RETRY_DELAY_MS);
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const delta = parsedDateMs - Date.now();
    if (delta > 0) {
      return Math.min(delta, SOLANA_RPC_MAX_RETRY_DELAY_MS);
    }
    return 0;
  }

  return null;
}

/**
 * Concurrency + minimum-spacing gate preventing bursty Solana RPC calls
 * from tripping public Devnet/Mainnet per-second rate limits.
 */
export class RpcRateLimiter {
  private readonly maxConcurrent: number;
  private readonly minSpacingMs: number;
  private readonly nowFn: () => number;
  private inFlight = 0;
  private lastDispatchAtMs = 0;
  private cooldownUntilMs = 0;
  private readonly queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerTargetMs = Infinity;

  constructor(options: RpcRateLimiterOptions = {}) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? SOLANA_RPC_MAX_CONCURRENT);
    this.minSpacingMs = Math.max(0, options.minSpacingMs ?? SOLANA_RPC_MIN_SPACING_MS);
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public notifyRateLimited(delayMs: number): void {
    if (!Number.isFinite(delayMs) || delayMs <= 0) {
      return;
    }
    const candidate = this.nowFn() + Math.min(delayMs, SOLANA_RPC_MAX_RETRY_DELAY_MS);
    if (candidate > this.cooldownUntilMs) {
      this.cooldownUntilMs = candidate;
    }
  }

  public run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            this.inFlight = Math.max(0, this.inFlight - 1);
            this.pump();
          });
      });
      this.pump();
    });
  }

  private schedulePump(waitMs: number, targetMs: number): void {
    if (this.timer !== null && this.timerTargetMs <= targetMs) {
      return;
    }
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timerTargetMs = targetMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerTargetMs = Infinity;
      this.pump();
    }, Math.max(1, waitMs));
  }

  private pump(): void {
    while (this.inFlight < this.maxConcurrent && this.queue.length > 0) {
      const now = this.nowFn();
      const earliestAllowedMs = Math.max(
        this.lastDispatchAtMs === 0 ? 0 : this.lastDispatchAtMs + this.minSpacingMs,
        this.cooldownUntilMs,
      );

      if (now < earliestAllowedMs) {
        this.schedulePump(earliestAllowedMs - now, earliestAllowedMs);
        return;
      }

      const next = this.queue.shift();
      if (!next) {
        return;
      }

      this.inFlight += 1;
      this.lastDispatchAtMs = now;
      next();
    }
  }
}

const globalForRpcLimiter = globalThis as unknown as {
  __vaultguardRpcEndpointLimiters?: Map<string, RpcRateLimiter>;
};

export function getGlobalRpcLimitersMap(): Map<string, RpcRateLimiter> {
  if (!globalForRpcLimiter.__vaultguardRpcEndpointLimiters) {
    globalForRpcLimiter.__vaultguardRpcEndpointLimiters = new Map<string, RpcRateLimiter>();
  }
  return globalForRpcLimiter.__vaultguardRpcEndpointLimiters;
}

function getEndpointLimiterKey(endpointUrl: string): string {
  try {
    return new URL(endpointUrl).origin;
  } catch {
    return endpointUrl;
  }
}

function getLimiterForEndpoint(endpointUrl: string): RpcRateLimiter {
  const endpointLimiters = getGlobalRpcLimitersMap();
  const key = getEndpointLimiterKey(endpointUrl);
  const existing = endpointLimiters.get(key);
  if (existing) {
    return existing;
  }
  const created = new RpcRateLimiter();
  endpointLimiters.set(key, created);
  return created;
}

export interface RateLimitedRpcFetchOptions {
  baseFetch?: typeof globalThis.fetch;
  limiter?: RpcRateLimiter;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxJitterMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

/**
 * Wraps fetch with max-2 concurrency, ~200ms request spacing, and exponential
 * backoff + jitter on HTTP 429 responses (up to 4 retries, honoring Retry-After).
 */
export function createRateLimitedRpcFetch(
  endpointUrl: string,
  options: RateLimitedRpcFetchOptions = {},
): typeof globalThis.fetch {
  const baseFetch = options.baseFetch ?? globalThis.fetch;
  const limiter = options.limiter ?? getLimiterForEndpoint(endpointUrl);
  const maxRetries = options.maxRetries ?? SOLANA_RPC_MAX_429_RETRIES;
  const baseBackoffMs = options.baseBackoffMs ?? SOLANA_RPC_BASE_BACKOFF_MS;
  const maxJitterMs = options.maxJitterMs ?? 250;
  const sleepFn = options.sleepFn ?? sleep;

  return async (
    input: Parameters<typeof globalThis.fetch>[0],
    init?: Parameters<typeof globalThis.fetch>[1],
  ): Promise<Response> => {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const response = await limiter.run(() => baseFetch(input, init));
      if (response.status !== 429 || attempt === maxRetries) {
        return response;
      }

      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      const jitterMs = maxJitterMs > 0 ? Math.floor(Math.random() * maxJitterMs) : 0;
      const expBackoffWithJitter = baseBackoffMs * Math.pow(2, attempt) + jitterMs;
      const delayMs = Math.min(
        retryAfterMs !== null
          ? Math.max(retryAfterMs + jitterMs, expBackoffWithJitter)
          : expBackoffWithJitter,
        SOLANA_RPC_MAX_RETRY_DELAY_MS,
      );

      await response.body?.cancel().catch(() => {});
      limiter.notifyRateLimited(delayMs);
      await sleepFn(delayMs);
    }

    throw new Error(`Exhausted ${maxRetries} Solana RPC 429 retry attempts.`);
  };
}

export function getSolanaRpcUrl(mode: OperatingMode, customRpcUrl?: string): string {
  if (customRpcUrl && customRpcUrl.trim().length > 0) {
    return customRpcUrl.trim();
  }
  const overrideRpcUrl = process.env['SOLANA_RPC_URL']?.trim();
  if (overrideRpcUrl) {
    return overrideRpcUrl;
  }
  if (mode === 'devnet') {
    return process.env['SOLANA_DEVNET_RPC_URL']?.trim() || DEFAULT_DEVNET_RPC_URL;
  }
  return process.env['SOLANA_MAINNET_RPC_URL']?.trim() || DEFAULT_MAINNET_RPC_URL;
}

export function sanitizeRpcErrorText(raw: string): string {
  let out = raw;
  for (const envVar of [
    'SOLANA_RPC_URL',
    'SOLANA_DEVNET_RPC_URL',
    'SOLANA_MAINNET_RPC_URL',
    'TELEGRAM_BOT_TOKEN',
    'COINGECKO_PRO_API_KEY',
    'COINGECKO_DEMO_API_KEY',
    'DEMO_ACTION_TOKEN',
    'DEMO_TOKEN',
    'MCP_DEMO_TOKEN',
  ]) {
    const val = process.env[envVar]?.trim();
    if (val && val.length >= 4) {
      out = out.split(val).join('[redacted]');
    }
  }
  return out
    .replace(/https?:\/\/[^\s"'`)]+/gi, '[redacted-rpc-url]')
    .replace(/api[-_]?key=[^\s&"'`]+/gi, 'api-key=[redacted]')
    .replace(/\b\d{8,11}:[A-Za-z0-9_-]{35}\b/g, '[redacted-telegram-token]');
}

/**
 * Executes a Solana RPC call and normalizes transport / 429-exhaustion / timeout errors
 * into a typed SolanaRpcUnavailableError (never leaking keyed RPC URLs).
 */
export async function withSolanaRpcErrorHandling<T>(
  mode: OperatingMode,
  operation: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SolanaConfigError || err instanceof SolanaRpcUnavailableError) {
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const lower = rawMsg.toLowerCase();
    const is429 = lower.includes('429') || lower.includes('too many requests') || lower.includes('rate limit');
    const retryAfterMs = is429 ? 15_000 : 10_000;
    const statusMatch = rawMsg.match(/\b(429|500|502|503|504)\b/);
    const statusCode = statusMatch ? Number(statusMatch[1]) : undefined;
    throw new SolanaRpcUnavailableError(
      `solana.rpc.${mode}`,
      `Solana RPC unavailable during ${operation}: ${sanitizeRpcErrorText(rawMsg)}`,
      retryAfterMs,
      statusCode,
    );
  }
}

export function createSolanaConnection(
  mode: OperatingMode,
  commitment: Commitment = 'confirmed',
  customRpcUrl?: string,
): Connection {
  const rpcUrl = getSolanaRpcUrl(mode, customRpcUrl);
  return new Connection(rpcUrl, {
    commitment,
    disableRetryOnRateLimit: true,
    fetch: createRateLimitedRpcFetch(rpcUrl),
  });
}

export async function confirmSignature(
  connection: Connection,
  signature: string,
  commitment: Commitment = 'confirmed',
): Promise<void> {
  const latestBlockhash = await connection.getLatestBlockhash(commitment);
  const confirmation = await connection.confirmTransaction(
    {
      signature,
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    },
    commitment,
  );
  if (confirmation.value.err) {
    throw new Error(
      `Solana transaction ${signature} failed confirmation: ${JSON.stringify(confirmation.value.err)}`,
    );
  }
}

/**
 * Decodes a base58 or JSON-array secret key from an environment variable.
 * Server-side only; never pass to client bundles.
 */
export function parseSecretKeyFromEnv(envVarName: string): Keypair {
  const raw = process.env[envVarName]?.trim();
  if (!raw) {
    throw new SolanaConfigError(
      `Missing required secret key env var ${envVarName}. Run npm run setup:devnet first.`,
    );
  }

  if (raw.startsWith('[')) {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 64) {
      throw new SolanaConfigError(`Invalid JSON keypair array in ${envVarName}.`);
    }
    return Keypair.fromSecretKey(Uint8Array.from(parsed.map((n) => Number(n))));
  }

  try {
    const decoded = bs58.decode(raw);
    return Keypair.fromSecretKey(decoded);
  } catch (err) {
    throw new SolanaConfigError(
      `Invalid base58 secret key in ${envVarName}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function parsePublicKey(value: string, label = 'publicKey'): PublicKey {
  try {
    return new PublicKey(value.trim());
  } catch (err) {
    throw new SolanaConfigError(
      `Invalid Solana PublicKey for ${label} ("${value}"): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export type ExplorerEntityKind = 'tx' | 'address';

export function explorerUrl(
  kind: ExplorerEntityKind,
  id: string,
  mode: OperatingMode,
): string {
  const cleanId = encodeURIComponent(id.trim());
  const segment = kind === 'tx' ? 'tx' : 'address';
  return `https://explorer.solana.com/${segment}/${cleanId}${mode === 'devnet' ? '?cluster=devnet' : ''}`;
}

export function getExplorerTxUrl(signature: string, mode: OperatingMode): string {
  return explorerUrl('tx', signature, mode);
}

export function getExplorerAddressUrl(address: string, mode: OperatingMode): string {
  return explorerUrl('address', address, mode);
}
