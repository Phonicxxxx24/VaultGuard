import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  SolanaConfigError,
  SolanaRpcUnavailableError,
  parseSecretKeyFromEnv,
  sanitizeRpcErrorText,
  type OperatingMode,
  type VaultHoldingsSnapshot,
} from '@vaultguard/core';
import type { AgentPermissionInfo } from './consoleTypes';

let envLoaded = false;

export function resolveWebPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['PORT']?.trim() || env['WEB_PORT']?.trim() || '3000';
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 65535 ? Math.floor(parsed) : 3000;
}

export function findWorkspaceRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(current, 'policy.config.json')) ||
      fs.existsSync(path.join(current, 'policy.config.example.json'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

export function ensureServerEnvLoaded(): string {
  const workspaceRoot = findWorkspaceRoot();
  if (!envLoaded && process.env['VAULTGUARD_SKIP_DOTENV']?.trim() !== '1') {
    const customEnv = process.env['VAULTGUARD_ENV_FILE']?.trim();
    const envPath = customEnv ? path.resolve(customEnv) : path.join(workspaceRoot, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
    envLoaded = true;
  }
  return workspaceRoot;
}

export function assertDevnetWriteAllowed(requestedMode?: string): void {
  if (requestedMode === 'mainnet') {
    throw new HttpActionError(
      400,
      'This write action is strictly Devnet-only and cannot be executed in Mainnet Read Mode.',
    );
  }
  const activeMode = process.env['SOLANA_ACTIVE_MODE']?.trim().toLowerCase();
  if (activeMode === 'mainnet') {
    throw new HttpActionError(
      400,
      'Devnet write actions are disabled while SOLANA_ACTIVE_MODE=mainnet.',
    );
  }
}

export class HttpActionError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'HttpActionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sanitizeServerErrorMessage(err: unknown): {
  statusCode: number;
  message: string;
  code?: string;
  retryAfterMs?: number;
  endpoint?: string;
} {
  if (err instanceof HttpActionError) {
    return { statusCode: err.statusCode, message: err.message, code: err.code };
  }

  const raw = err instanceof Error ? err.message : String(err);
  let sanitized = sanitizeRpcErrorText(raw)
    .replace(/\bCOINGECKO_PRO_API_KEY\b/g, 'server CoinGecko Pro API key')
    .replace(/\bCOINGECKO_DEMO_API_KEY\b/g, 'server CoinGecko Demo API key')
    .replace(/\bAGENT_PROPOSER_SECRET_KEY\b/g, 'server agent proposer keypair')
    .replace(/\bDEMO_SIGNER_1_SECRET_KEY\b/g, 'server demo signer 1 keypair')
    .replace(/\bDEMO_SIGNER_2_SECRET_KEY\b/g, 'server demo signer 2 keypair')
    .replace(/\bDEMO_ACTION_TOKEN\b/g, 'operator token')
    .replace(/\bDEMO_TOKEN\b/g, 'operator token')
    .replace(/\bOPERATOR_TOKEN\b/g, 'operator token')
    .replace(/\bMCP_DEMO_TOKEN\b/g, 'MCP bearer token')
    .replace(/\bTELEGRAM_BOT_TOKEN\b/g, 'server Telegram bot token');

  const secretEnvValues = [
    process.env['DEMO_ACTION_TOKEN'],
    process.env['DEMO_TOKEN'],
    process.env['OPERATOR_TOKEN'],
    process.env['MCP_DEMO_TOKEN'],
    process.env['TELEGRAM_BOT_TOKEN'],
    process.env['COINGECKO_PRO_API_KEY'],
    process.env['SOLANA_RPC_URL'],
    process.env['SOLANA_DEVNET_RPC_URL'],
    process.env['SOLANA_MAINNET_RPC_URL'],
  ];
  for (const val of secretEnvValues) {
    const trimmed = val?.trim();
    if (trimmed && trimmed.length >= 6) {
      sanitized = sanitized.split(trimmed).join('[redacted-secret]');
    }
  }

  if (err instanceof SolanaConfigError) {
    return { statusCode: 400, message: sanitized, code: err.code };
  }
  if (err instanceof SolanaRpcUnavailableError) {
    return {
      statusCode: 503,
      message: sanitized,
      code: 'RPC_UNAVAILABLE',
      retryAfterMs: err.retryAfterMs,
      endpoint: err.endpoint,
    };
  }
  return { statusCode: 500, message: sanitized };
}

export function resolveAgentPermissionInfo(
  mode: OperatingMode,
  holdingsSnapshot: VaultHoldingsSnapshot,
): AgentPermissionInfo {
  const summary = holdingsSnapshot.multisigSummary;

  let configuredAgentPubkey: string | null = null;
  if (mode === 'devnet') {
    try {
      configuredAgentPubkey = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY').publicKey.toBase58();
    } catch {
      configuredAgentPubkey = null;
    }
  }

  if (!summary) {
    return {
      checkedOnchain: false,
      mode,
      multisigPda: holdingsSnapshot.multisigPda,
      vaultPda: holdingsSnapshot.vaultPda,
      threshold: null,
      memberCount: 0,
      agentPubkey: configuredAgentPubkey,
      permissionsMask: null,
      canInitiate: false,
      canVote: false,
      canExecute: false,
      isInitiateOnly: false,
      label:
        mode === 'mainnet'
          ? 'Direct Vault PDA (read-only; no Multisig account members)'
          : 'Multisig account metadata unavailable',
      members: [],
    };
  }

  const matchedMember =
    (configuredAgentPubkey
      ? summary.members.find((m) => m.pubkey === configuredAgentPubkey)
      : undefined) ??
    summary.members.find((m) => m.canInitiate && !m.canVote && !m.canExecute) ??
    null;

  if (!matchedMember) {
    return {
      checkedOnchain: true,
      mode,
      multisigPda: summary.multisigPda,
      vaultPda: summary.vaultPda,
      threshold: summary.threshold,
      memberCount: summary.members.length,
      agentPubkey: configuredAgentPubkey,
      permissionsMask: null,
      canInitiate: false,
      canVote: false,
      canExecute: false,
      isInitiateOnly: false,
      label:
        mode === 'mainnet'
          ? `Read-Only Inspection (${summary.threshold}-of-${summary.members.length} Multisig)`
          : 'Agent key not found in Multisig members',
      members: summary.members,
    };
  }

  const isInitiateOnly =
    matchedMember.permissionsMask === 1 &&
    matchedMember.canInitiate &&
    !matchedMember.canVote &&
    !matchedMember.canExecute;

  const label = isInitiateOnly
    ? `Mask: ${matchedMember.permissionsMask} (Initiate Only — Cannot Vote/Execute)`
    : `Mask: ${matchedMember.permissionsMask} (Initiate=${String(matchedMember.canInitiate)}, Vote=${String(matchedMember.canVote)}, Execute=${String(matchedMember.canExecute)})`;

  return {
    checkedOnchain: true,
    mode,
    multisigPda: summary.multisigPda,
    vaultPda: summary.vaultPda,
    threshold: summary.threshold,
    memberCount: summary.members.length,
    agentPubkey: matchedMember.pubkey,
    permissionsMask: matchedMember.permissionsMask,
    canInitiate: matchedMember.canInitiate,
    canVote: matchedMember.canVote,
    canExecute: matchedMember.canExecute,
    isInitiateOnly,
    label,
    members: summary.members,
  };
}
