import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Coingecko from '@coingecko/coingecko-typescript';
import { getCoinGeckoClient } from '../coingecko/client';
import { createSolanaConnection, sanitizeRpcErrorText } from '../solana/connection';
import type { OperatingMode } from '../types';
import { createRunStore, findWorkspaceRootDir, resolveDataDir } from './runStore';

export const HEALTH_PROBE_CACHE_TTL_MS = 45_000;
const HEALTH_PROBE_TIMEOUT_MS = 4_000;

interface CachedHealthProbe {
  dataDir: string;
  mode: OperatingMode;
  store: { ok: boolean; error?: string };
  coinGecko: { ok: boolean; error?: string };
  rpc: { ok: boolean; mode: OperatingMode; slot?: number; error?: string };
  expiresAtMs: number;
}

const globalForHealth = globalThis as unknown as {
  __vaultguardHealthProbeCache?: CachedHealthProbe;
};

export interface ProcessHealthLiteReport {
  status: 'ok';
  version: string;
  uptimeSeconds: number;
}

export interface SystemHealthReport {
  status: 'ok' | 'degraded' | 'unhealthy';
  service: string;
  version: string;
  uptimeSeconds: number;
  storeWritable: boolean;
  coinGeckoReachable: boolean;
  rpcReachable: boolean;
  timestampUtc: string;
  checks: {
    store: { ok: boolean; cached?: boolean; error?: string };
    coinGecko: { ok: boolean; cached: boolean; error?: string };
    rpc: { ok: boolean; mode: OperatingMode; slot?: number; cached: boolean; error?: string };
  };
}

export function clearHealthProbeCache(): void {
  delete globalForHealth.__vaultguardHealthProbeCache;
}

export function getProcessHealthLite(options?: {
  workspaceRoot?: string;
  version?: string;
}): ProcessHealthLiteReport {
  const workspaceRoot = options?.workspaceRoot ?? findWorkspaceRootDir();
  return {
    status: 'ok',
    version: options?.version ?? readServiceVersion(workspaceRoot),
    uptimeSeconds: Math.floor(process.uptime()),
  };
}

function readServiceVersion(workspaceRoot: string): string {
  try {
    const pkgPath = path.join(workspaceRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
        return parsed.version.trim();
      }
    }
  } catch {
    // Fallback below
  }
  return '0.1.0';
}

function checkRunStoreWritable(workspaceRoot: string, dataDir?: string): { ok: boolean; error?: string } {
  try {
    const store = createRunStore({ workspaceRoot, dataDir });
    store.ensureDir();
    const probePath = store.getFilePath(`.healthcheck.${process.pid}.${randomUUID()}`);
    fs.writeFileSync(probePath, 'ok\n', 'utf8');
    fs.unlinkSync(probePath);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
    };
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function probeCoinGecko(): Promise<{ ok: boolean; error?: string }> {
  try {
    const client = getCoinGeckoClient();
    await withTimeout(
      client.ping.get({ maxRetries: 0, timeout: HEALTH_PROBE_TIMEOUT_MS }),
      HEALTH_PROBE_TIMEOUT_MS + 500,
      'CoinGecko ping',
    );
    return { ok: true };
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    if (err instanceof Coingecko.AuthenticationError) {
      msg = 'CoinGecko authentication failed (401)';
    } else if (err instanceof Coingecko.PermissionDeniedError) {
      msg = 'CoinGecko permission denied (403)';
    } else if (err instanceof Coingecko.RateLimitError) {
      msg = 'CoinGecko rate limited (429)';
    }
    return {
      ok: false,
      error: sanitizeRpcErrorText(msg),
    };
  }
}

async function probeSolanaRpc(): Promise<{
  ok: boolean;
  mode: OperatingMode;
  slot?: number;
  error?: string;
}> {
  const mode: OperatingMode = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim()
    ? 'devnet'
    : 'mainnet';
  try {
    const connection = createSolanaConnection(mode, 'confirmed');
    const slot = await withTimeout(
      connection.getSlot('confirmed'),
      HEALTH_PROBE_TIMEOUT_MS,
      `Solana ${mode} RPC getSlot`,
    );
    return { ok: true, mode, slot };
  } catch (err) {
    return {
      ok: false,
      mode,
      error: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Evaluates local store writability, live CoinGecko reachability, and Solana RPC reachability.
 * Caches dependency checks for 45s on globalThis and guarantees zero secret leakage.
 */
export async function checkSystemHealth(options: {
  service: string;
  workspaceRoot?: string;
  dataDir?: string;
  version?: string;
  fresh?: boolean;
}): Promise<SystemHealthReport> {
  const workspaceRoot = options.workspaceRoot ?? findWorkspaceRootDir();
  const version = options.version ?? readServiceVersion(workspaceRoot);
  const resolvedDataDir = resolveDataDir({ workspaceRoot, dataDir: options.dataDir });
  const currentMode: OperatingMode = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim()
    ? 'devnet'
    : 'mainnet';

  const now = Date.now();
  const cached = !options.fresh ? globalForHealth.__vaultguardHealthProbeCache : undefined;
  const cacheHit =
    Boolean(cached) &&
    cached!.expiresAtMs > now &&
    cached!.dataDir === resolvedDataDir &&
    cached!.mode === currentMode;

  let storeCheck: { ok: boolean; error?: string };
  let cgRes: { ok: boolean; error?: string };
  let rpcRes: { ok: boolean; mode: OperatingMode; slot?: number; error?: string };
  let probeCached = false;

  if (cacheHit && cached) {
    storeCheck = cached.store;
    cgRes = cached.coinGecko;
    rpcRes = cached.rpc;
    probeCached = true;
  } else {
    storeCheck = checkRunStoreWritable(workspaceRoot, options.dataDir);
    const [cg, rpc] = await Promise.all([probeCoinGecko(), probeSolanaRpc()]);
    cgRes = cg;
    rpcRes = rpc;
    globalForHealth.__vaultguardHealthProbeCache = {
      dataDir: resolvedDataDir,
      mode: currentMode,
      store: storeCheck,
      coinGecko: cgRes,
      rpc: rpcRes,
      expiresAtMs: Date.now() + HEALTH_PROBE_CACHE_TTL_MS,
    };
  }

  const status: SystemHealthReport['status'] = !storeCheck.ok
    ? 'unhealthy'
    : cgRes.ok && rpcRes.ok
      ? 'ok'
      : 'degraded';

  return {
    status,
    service: options.service,
    version,
    uptimeSeconds: Math.floor(process.uptime()),
    storeWritable: storeCheck.ok,
    coinGeckoReachable: cgRes.ok,
    rpcReachable: rpcRes.ok,
    timestampUtc: new Date().toISOString(),
    checks: {
      store: { ...storeCheck, cached: probeCached },
      coinGecko: { ...cgRes, cached: probeCached },
      rpc: { ...rpcRes, cached: probeCached },
    },
  };
}
