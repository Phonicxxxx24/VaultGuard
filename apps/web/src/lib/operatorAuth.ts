import crypto from 'node:crypto';
import {
  createRunStore,
  createSolanaConnection,
  listSquadsProposals,
  parsePublicKey,
} from '@vaultguard/core';
import type { PublicActionsMode } from './consoleTypes';
import { parseTrustProxyConfig } from './rateLimit';

export const OPERATOR_TOKEN_REQUIRED_MESSAGE =
  'Operator token required — see demo video or run locally';

export type MutatingActionKind =
  | 'propose'
  | 'guardrail'
  | 'execute'
  | 'notify'
  | 'adminReset';

interface LimitedThrottleState {
  lastMutationAtMs: number;
  lastAction: string | null;
}

const LIMITED_THROTTLE_FILENAME = 'limited-throttle.json';
const LIMITED_COOLDOWN_MS = 60_000;
const LIMITED_MAX_ACTIVE_PROPOSALS = 3;

export function getPublicActionsMode(): PublicActionsMode {
  const raw = process.env['PUBLIC_ACTIONS']?.trim().toLowerCase();
  if (raw === 'readonly' || raw === 'limited' || raw === 'full') {
    return raw;
  }
  return process.env['NODE_ENV'] === 'production' ? 'readonly' : 'full';
}

export function getConfiguredDemoTokens(): string[] {
  const primary = [process.env['DEMO_TOKEN'], process.env['DEMO_ACTION_TOKEN']]
    .map((v) => v?.trim() ?? '')
    .filter((v) => v.length > 0);

  if (primary.length > 0) {
    return Array.from(new Set(primary));
  }

  const fallbacks = [process.env['OPERATOR_TOKEN'], process.env['MCP_DEMO_TOKEN']]
    .map((v) => v?.trim() ?? '')
    .filter((v) => v.length > 0);
  return Array.from(new Set(fallbacks));
}

export function getConfiguredDemoToken(): string | null {
  return getConfiguredDemoTokens()[0] ?? null;
}

export function constantTimeTokenEqual(expected: string, provided: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function extractHostname(request: Request): string {
  const trustProxy = parseTrustProxyConfig();
  const forwardedHost = trustProxy.enabled ? request.headers.get('x-forwarded-host') : null;
  const hostHeader = (forwardedHost || request.headers.get('host') || '').trim();
  if (hostHeader) {
    const first = hostHeader.split(',')[0]?.trim() ?? '';
    if (first.startsWith('[')) {
      const endBracket = first.indexOf(']');
      if (endBracket !== -1) {
        return first.slice(0, endBracket + 1).toLowerCase();
      }
    }
    return first.replace(/:\d+$/, '').toLowerCase();
  }

  try {
    return new URL(request.url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isLocalhostHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

/**
 * Rejects operator token transport over plain HTTP in production (except localhost).
 */
export function isInsecureHttpInProduction(request: Request): boolean {
  if (process.env['NODE_ENV'] !== 'production') {
    return false;
  }

  const hostname = extractHostname(request);
  if (isLocalhostHost(hostname)) {
    return false;
  }

  try {
    const parsedUrl = new URL(request.url);
    if (parsedUrl.protocol === 'https:') {
      return false;
    }
  } catch {
    // Fall through to proxy protocol check
  }

  const trustProxy = parseTrustProxyConfig();
  if (trustProxy.enabled) {
    const protoHeader = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (protoHeader === 'https') {
      return false;
    }
  }

  return true;
}

export interface DemoTokenCheckResult {
  tokenConfigured: boolean;
  provided: boolean;
  valid: boolean;
  insecureHttp: boolean;
}

export function verifyDemoTokenRequest(request: Request): DemoTokenCheckResult {
  const configuredTokens = getConfiguredDemoTokens();
  const tokenConfigured = configuredTokens.length > 0;
  const providedRaw = request.headers.get('x-demo-token')?.trim() ?? '';
  if (!providedRaw) {
    return {
      tokenConfigured,
      provided: false,
      valid: false,
      insecureHttp: false,
    };
  }

  if (isInsecureHttpInProduction(request)) {
    return {
      tokenConfigured,
      provided: true,
      valid: false,
      insecureHttp: true,
    };
  }

  const valid =
    tokenConfigured &&
    configuredTokens.some((expected) => constantTimeTokenEqual(expected, providedRaw));
  return {
    tokenConfigured,
    provided: true,
    valid,
    insecureHttp: false,
  };
}

export type OperatorAuthDecision =
  | {
      allowed: true;
      publicActions: PublicActionsMode;
      unlocked: boolean;
    }
  | {
      allowed: false;
      statusCode: 403 | 429 | 503;
      code: string;
      error: string;
      retryAfterMs?: number;
    };

export async function authorizeMutatingAction(
  request: Request,
  options: {
    actionKind: MutatingActionKind;
    workspaceRoot: string;
    isDryRun?: boolean;
  },
): Promise<OperatorAuthDecision> {
  const tokenCheck = verifyDemoTokenRequest(request);
  if (tokenCheck.insecureHttp) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'HTTPS_REQUIRED',
      error: 'Operator token is rejected over plain HTTP in production. Use HTTPS or localhost.',
    };
  }

  if (tokenCheck.provided && !tokenCheck.valid) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'INVALID_OPERATOR_TOKEN',
      error: 'Invalid operator token.',
    };
  }

  const publicActions = getPublicActionsMode();

  if (options.actionKind === 'adminReset') {
    if (!tokenCheck.valid) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'OPERATOR_TOKEN_REQUIRED',
        error: OPERATOR_TOKEN_REQUIRED_MESSAGE,
      };
    }
    return {
      allowed: true,
      publicActions,
      unlocked: true,
    };
  }

  if (tokenCheck.valid) {
    return {
      allowed: true,
      publicActions,
      unlocked: true,
    };
  }

  if (publicActions === 'readonly') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'OPERATOR_TOKEN_REQUIRED',
      error: OPERATOR_TOKEN_REQUIRED_MESSAGE,
    };
  }

  if (publicActions === 'limited') {
    const store = createRunStore({ workspaceRoot: options.workspaceRoot });
    const now = Date.now();
    const current = store.readJsonState<LimitedThrottleState>(LIMITED_THROTTLE_FILENAME, {
      lastMutationAtMs: 0,
      lastAction: null,
    });
    const elapsed = now - current.lastMutationAtMs;
    if (current.lastMutationAtMs > 0 && elapsed < LIMITED_COOLDOWN_MS) {
      const retryAfterMs = LIMITED_COOLDOWN_MS - elapsed;
      return {
        allowed: false,
        statusCode: 429,
        code: 'LIMITED_RATE_EXCEEDED',
        retryAfterMs,
        error: `Public limited mode allows 1 mutating action every 60s. Retry in ${Math.max(1, Math.ceil(retryAfterMs / 1000))}s or unlock with Operator Token.`,
      };
    }

    if (options.actionKind === 'propose' && !options.isDryRun) {
      const multisigEnv = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
      if (multisigEnv) {
        try {
          const connection = createSolanaConnection('devnet', 'confirmed');
          const proposals = await listSquadsProposals(
            connection,
            parsePublicKey(multisigEnv, 'multisigPda'),
            'devnet',
            15,
          );
          const activeCount = proposals.filter((p) => p.status === 'Active').length;
          if (activeCount >= LIMITED_MAX_ACTIVE_PROPOSALS) {
            return {
              allowed: false,
              statusCode: 429,
              code: 'LIMITED_ACTIVE_CAP',
              error: `Public limited mode caps Active Devnet proposals at ${LIMITED_MAX_ACTIVE_PROPOSALS} (${activeCount} currently Active). Execute or reset existing proposals, or unlock with Operator Token.`,
            };
          }
        } catch {
          // If RPC read fails, let downstream propose route emit typed 503 UNAVAILABLE
        }
      }
    }

    let claimed = false;
    let remainingMs = 0;
    store.updateJsonState<LimitedThrottleState>(
      LIMITED_THROTTLE_FILENAME,
      { lastMutationAtMs: 0, lastAction: null },
      (prev) => {
        const ts = Date.now();
        const delta = ts - prev.lastMutationAtMs;
        if (prev.lastMutationAtMs > 0 && delta < LIMITED_COOLDOWN_MS) {
          remainingMs = LIMITED_COOLDOWN_MS - delta;
          claimed = false;
          return prev;
        }
        claimed = true;
        return {
          lastMutationAtMs: ts,
          lastAction: options.actionKind,
        };
      },
    );

    if (!claimed) {
      return {
        allowed: false,
        statusCode: 429,
        code: 'LIMITED_RATE_EXCEEDED',
        retryAfterMs: remainingMs,
        error: `Public limited mode allows 1 mutating action every 60s. Retry in ${Math.max(1, Math.ceil(remainingMs / 1000))}s.`,
      };
    }
  }

  return {
    allowed: true,
    publicActions,
    unlocked: false,
  };
}
