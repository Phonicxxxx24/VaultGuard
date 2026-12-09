import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as multisig from '@sqds/multisig';
import {
  SQUADS_DEVNET_APP_URL,
  atomicWriteFileSync,
  createRunStore,
  createSolanaConnection,
  escapeTelegramHtml,
  evaluateTreasury,
  getConsolePublicUrl,
  getExplorerAddressUrl,
  listSquadsProposals,
  parsePublicKey,
  parseSecretKeyFromEnv,
  sendTelegramMessage,
  type EvaluateTreasuryOutcome,
  type SquadsProposalSummary,
} from '@vaultguard/core';

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat?: {
      id: number | string;
      type?: string;
    };
    from?: {
      id: number | string;
      username?: string;
    };
    text?: string;
  };
}

export interface DaemonRunLogSummary {
  runId: string;
  timestampUtc: string;
  outcomeStatus: string;
  overallPolicyStatus: string | null;
  paperTotalUsd: number | null;
  realizableTotalUsd: number | null;
  liquidityHaircutUsd: number | null;
  stableRunwayMonths: number | null;
  cooldown?: {
    inCooldown?: boolean;
    existingTransactionIndex?: number;
    existingProposalPda?: string;
  };
  proposal?: {
    transactionIndex: number;
    proposalPda: string;
    vaultTxSignature: string;
    proposalSignature: string;
    memoTag: string;
  } | null;
  receiptCount?: number;
}

export interface TelegramCommandDeps {
  workspaceRoot: string;
  evaluateFn?: () => Promise<EvaluateTreasuryOutcome>;
  listProposalsFn?: (limit?: number) => Promise<SquadsProposalSummary[]>;
  getAgentMaskFn?: () => Promise<{ mask: number | null; label: string }>;
  readRunsFn?: (limit?: number) => DaemonRunLogSummary[];
}

function fmtUsd(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: digits === 2 ? 2 : 0,
    maximumFractionDigits: digits,
  })}`;
}

function fmtMonths(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toFixed(2)} mo`;
}

function shortAddr(addr: string): string {
  return addr.length > 14 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr;
}

export function readRecentDaemonRunsFromDisk(
  workspaceRoot: string,
  limit = 5,
): DaemonRunLogSummary[] {
  const store = createRunStore({ workspaceRoot });
  return store.readRuns<DaemonRunLogSummary & Record<string, unknown>>(limit).runs;
}

async function defaultGetAgentMask(): Promise<{ mask: number | null; label: string }> {
  const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
  if (!multisigAddr) {
    return { mask: null, label: 'Multisig PDA not configured' };
  }
  const connection = createSolanaConnection('devnet', 'confirmed');
  const multisigPda = parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA');
  const msInfo = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);

  let agentPubkey: string | null = null;
  try {
    agentPubkey = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY').publicKey.toBase58();
  } catch {
    agentPubkey = null;
  }

  const member =
    (agentPubkey ? msInfo.members.find((m) => m.key.toBase58() === agentPubkey) : undefined) ??
    msInfo.members.find(
      (m) =>
        multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Initiate) &&
        !multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Vote) &&
        !multisig.types.Permissions.has(m.permissions, multisig.types.Permission.Execute),
    );

  if (!member) {
    return { mask: null, label: 'Agent member not found onchain' };
  }

  const mask = member.permissions.mask;
  return {
    mask,
    label:
      mask === 1
        ? 'Mask: 1 (Initiate Only — Cannot Vote/Execute)'
        : `Mask: ${mask}`,
  };
}

async function defaultListProposals(limit = 8): Promise<SquadsProposalSummary[]> {
  const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
  if (!multisigAddr) {
    return [];
  }
  const connection = createSolanaConnection('devnet', 'confirmed');
  const multisigPda = parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA');
  return listSquadsProposals(connection, multisigPda, 'devnet', limit);
}

function formatReceiptFooter(receiptIds: readonly string[], bundleSha?: string): string {
  const shortHash = bundleSha?.trim() ? bundleSha.trim().slice(0, 12) : 'none';
  const consoleUrl = getConsolePublicUrl();
  return `\n<b>Proof:</b> ${receiptIds.length} receipts, bundle <code>${escapeTelegramHtml(shortHash)}</code> · <a href="${escapeTelegramHtml(consoleUrl)}">Console</a>\n<i>Powered by <a href="https://www.coingecko.com/en/api">CoinGecko API</a></i>`;
}

export async function handleTelegramSlashCommand(
  rawText: string,
  deps: TelegramCommandDeps,
): Promise<string> {
  const firstToken = rawText.trim().split(/\s+/)[0] ?? '';
  const command = firstToken.split('@')[0]?.toLowerCase() ?? '';

  const evalFn = deps.evaluateFn ?? (() => evaluateTreasury({ mode: 'devnet' }));
  const listPropFn = deps.listProposalsFn ?? ((limit = 8) => defaultListProposals(limit));
  const maskFn = deps.getAgentMaskFn ?? defaultGetAgentMask;
  const readRunsFn =
    deps.readRunsFn ?? ((limit = 5) => readRecentDaemonRunsFromDisk(deps.workspaceRoot, limit));

  if (command === '/help' || command === '/start') {
    return [
      '<b>VaultGuard Squads v4 Agent Commands</b>',
      '• /status — Live Paper vs. Realizable Runway, Hidden Haircut, and BREACH/HEALTHY status',
      '• /news — Latest daemon runs, recent Squads v4 proposals, and agent Mask: 1 guardrail state',
      '• /tranches — Active slippage-capped tranche breakdown &amp; estimated slippage saved',
      '• /proposals — Onchain Squads v4 proposal list with vote counts &amp; Explorer links',
      '• /help — Show this command menu',
    ].join('\n');
  }

  if (command === '/status') {
    const outcome = await evalFn();
    if (outcome.status !== 'OK') {
      return `<b>VaultGuard Status: UNAVAILABLE</b>\nEndpoint: <code>${escapeTelegramHtml(outcome.endpoint)}</code>\nReason: ${escapeTelegramHtml(outcome.reason)}${formatReceiptFooter(outcome.receipts.map((r) => r.id))}`;
    }

    const { result } = outcome;
    const { valuation, policyEvaluation, brief } = result;
    const statusLabel =
      policyEvaluation.overallStatus === 'COMPLIANT'
        ? 'HEALTHY (COMPLIANT)'
        : policyEvaluation.overallStatus;
    const flagged = policyEvaluation.rules.filter((r) => r.status !== 'PASS');

    const lines = [
      `<b>VaultGuard Treasury Status: ${escapeTelegramHtml(statusLabel)}</b>`,
      `• <b>Paper Runway:</b> ${fmtMonths(policyEvaluation.paperRunwayMonths)} (${fmtUsd(valuation.paperTotalUsd)})`,
      `• <b>Realizable Runway:</b> ${fmtMonths(policyEvaluation.realizableRunwayMonths)} (${fmtUsd(valuation.realizableTotalUsd)})`,
      `• <b>Hidden Liquidity Haircut:</b> ${fmtUsd(valuation.liquidityHaircutUsd)} (${valuation.liquidityHaircutPct.toFixed(2)}%)`,
      `• <b>Stablecoin Runway:</b> ${fmtMonths(policyEvaluation.stableRunwayMonths)} (${fmtUsd(valuation.stablePaperUsd)})`,
    ];

    if (flagged.length > 0) {
      lines.push('\n<b>Flagged Rules:</b>');
      for (const rule of flagged.slice(0, 6)) {
        lines.push(`• [${escapeTelegramHtml(rule.status)}] ${escapeTelegramHtml(rule.detail)}`);
      }
    } else {
      lines.push('\nAll deterministic treasury policy rules PASS.');
    }

    lines.push(formatReceiptFooter(brief.citedReceiptIds, brief.receiptBundleSha256));
    return lines.join('\n');
  }

  if (command === '/tranches') {
    const outcome = await evalFn();
    if (outcome.status !== 'OK') {
      return `<b>VaultGuard Tranches: UNAVAILABLE</b>\n${escapeTelegramHtml(outcome.reason)}${formatReceiptFooter(outcome.receipts.map((r) => r.id))}`;
    }

    const { trancheSummary, brief } = outcome.result;
    if (trancheSummary.plans.length === 0) {
      return `<b>VaultGuard Tranche Plan</b>\nNo rebalance trim is currently required.${formatReceiptFooter(brief.citedReceiptIds, brief.receiptBundleSha256)}`;
    }

    const lines = [
      '<b>VaultGuard Liquidity-Safe Tranche Plan</b>',
      `• <b>Total Target Trim:</b> ${fmtUsd(trancheSummary.totalTargetTrimUsd)}`,
      `• <b>Naive Slippage:</b> ${fmtUsd(trancheSummary.totalNaiveSlippageUsd)} → <b>Tranched:</b> ${fmtUsd(trancheSummary.totalTranchedSlippageUsd)}`,
      `• <b>Estimated Slippage Saved:</b> ${fmtUsd(trancheSummary.totalSlippageSavedUsd)}`,
    ];

    for (const plan of trancheSummary.plans) {
      if (plan.blocked) {
        lines.push(
          `\n• <b>${escapeTelegramHtml(plan.symbol)}:</b> BLOCKED (${escapeTelegramHtml(plan.blockReason ?? 'BLOCKED')})`,
        );
      } else {
        const t1 = plan.tranches[0];
        lines.push(
          `\n• <b>${escapeTelegramHtml(plan.symbol)}</b> (${fmtUsd(plan.targetTrimUsd)} | basis=<code>${escapeTelegramHtml(plan.volumeBasis)}</code>): ${plan.trancheCount} tranche(s), Tranche 1 = ${fmtUsd(t1?.usdAmount ?? 0)} (${t1?.tokenAmount.toFixed(2) ?? '0'} ${escapeTelegramHtml(plan.symbol)}), max impact ${plan.maxTrancheImpactPct.toFixed(2)}% vs. naive ${plan.naiveImpactPct.toFixed(2)}% — saves <b>${fmtUsd(plan.slippageSavedUsd)}</b>`,
        );
      }
    }

    lines.push(formatReceiptFooter(brief.citedReceiptIds, brief.receiptBundleSha256));
    return lines.join('\n');
  }

  if (command === '/proposals') {
    const [proposals, evalOutcome] = await Promise.all([listPropFn(8), evalFn()]);
    const citedIds =
      evalOutcome.status === 'OK'
        ? evalOutcome.result.brief.citedReceiptIds
        : evalOutcome.receipts.map((r) => r.id);
    const bundleSha =
      evalOutcome.status === 'OK' ? evalOutcome.result.brief.receiptBundleSha256 : undefined;

    if (proposals.length === 0) {
      return `<b>Squads v4 Proposals (Devnet)</b>\nNo proposals found for the active Multisig PDA.${formatReceiptFooter(citedIds, bundleSha)}`;
    }

    const lines = [
      `<b>Squads v4 Proposals (Devnet · showing ${proposals.length})</b>`,
      `Inspect in <a href="${SQUADS_DEVNET_APP_URL}">backup.app.squads.so</a> (Custom RPC: <code>https://api.devnet.solana.com</code>)`,
    ];

    for (const p of proposals) {
      const explorerUrl =
        p.explorerProposalUrl || getExplorerAddressUrl(p.proposalPda, 'devnet');
      const memoPart = p.memo ? ` | <code>${escapeTelegramHtml(p.memo)}</code>` : '';
      lines.push(
        `• <b>#${p.transactionIndex} [${escapeTelegramHtml(p.status)}]</b> Votes ${p.approvedCount}/${p.threshold} · <a href="${escapeTelegramHtml(explorerUrl)}">${escapeTelegramHtml(shortAddr(p.proposalPda))}</a>${memoPart}`,
      );
    }

    lines.push(formatReceiptFooter(citedIds, bundleSha));
    return lines.join('\n');
  }

  if (command === '/news') {
    const [runs, proposals, maskInfo, evalOutcome] = await Promise.all([
      Promise.resolve(readRunsFn(4)),
      listPropFn(4),
      maskFn(),
      evalFn(),
    ]);

    const citedIds =
      evalOutcome.status === 'OK'
        ? evalOutcome.result.brief.citedReceiptIds
        : evalOutcome.receipts.map((r) => r.id);
    const bundleSha =
      evalOutcome.status === 'OK' ? evalOutcome.result.brief.receiptBundleSha256 : undefined;

    const lines = [
      '<b>VaultGuard Agent Activity &amp; Status (/news)</b>',
      `• <b>Agent Onchain Permission:</b> ${escapeTelegramHtml(maskInfo.label)}`,
    ];

    if (evalOutcome.status === 'OK') {
      lines.push(
        `• <b>Live Policy:</b> ${escapeTelegramHtml(evalOutcome.result.policyEvaluation.overallStatus)} | Paper ${fmtUsd(evalOutcome.result.valuation.paperTotalUsd)} vs. Realizable ${fmtUsd(evalOutcome.result.valuation.realizableTotalUsd)}`,
      );
    }

    lines.push('\n<b>Latest Daemon Runs:</b>');
    if (runs.length === 0) {
      lines.push('• No daemon runs logged yet.');
    } else {
      for (const r of runs) {
        const propNote = r.proposal
          ? ` → drafted #${r.proposal.transactionIndex} (${r.proposal.memoTag})`
          : r.cooldown?.inCooldown
            ? ` → cooldown (#${String(r.cooldown.existingTransactionIndex ?? '?')})`
            : '';
        lines.push(
          `• <code>${escapeTelegramHtml(r.timestampUtc.slice(0, 19))}Z</code> [${escapeTelegramHtml(r.outcomeStatus)}]${escapeTelegramHtml(propNote)}`,
        );
      }
    }

    lines.push('\n<b>Recent Squads v4 Proposals:</b>');
    if (proposals.length === 0) {
      lines.push('• No onchain proposals found.');
    } else {
      for (const p of proposals) {
        lines.push(
          `• #${p.transactionIndex} [${escapeTelegramHtml(p.status)}] ${p.approvedCount}/${p.threshold} votes · <a href="${escapeTelegramHtml(p.explorerProposalUrl)}">${escapeTelegramHtml(shortAddr(p.proposalPda))}</a>`,
        );
      }
    }

    lines.push(formatReceiptFooter(citedIds, bundleSha));
    return lines.join('\n');
  }

  return [
    `Unknown command: <code>${escapeTelegramHtml(firstToken || rawText)}</code>`,
    'Use /help to view supported VaultGuard commands (/status, /news, /tranches, /proposals, /help).',
  ].join('\n');
}

export function parseAllowedTelegramChatIds(
  explicit?: string | readonly string[] | ReadonlySet<string>,
): Set<string> {
  if (explicit instanceof Set) {
    return new Set(Array.from(explicit, (s) => String(s).trim()).filter(Boolean));
  }
  if (Array.isArray(explicit)) {
    return new Set(explicit.map((s) => String(s).trim()).filter(Boolean));
  }
  const raw =
    typeof explicit === 'string'
      ? explicit
      : (process.env['TELEGRAM_ALLOWED_CHAT_IDS'] ?? '');
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
}

export async function processTelegramUpdate(
  update: TelegramUpdate,
  allowedChatIds: string | readonly string[] | ReadonlySet<string> | undefined,
  deps: TelegramCommandDeps,
  sendFn: (chatId: string | number, text: string) => Promise<unknown> = (chatId, text) =>
    sendTelegramMessage(chatId, text),
): Promise<{ handled: boolean; reason?: string; chatId?: string }> {
  const msg = update.message;
  const text = msg?.text?.trim();
  if (!msg || !text || !text.startsWith('/')) {
    return { handled: false, reason: 'NON_COMMAND' };
  }

  const allowedSet = parseAllowedTelegramChatIds(allowedChatIds);
  if (allowedSet.size === 0) {
    return { handled: false, reason: 'NO_ALLOWED_CHAT_IDS' };
  }

  const incomingChatId = msg.chat?.id !== undefined ? String(msg.chat.id).trim() : '';
  if (!incomingChatId || !allowedSet.has(incomingChatId)) {
    return {
      handled: false,
      reason: 'UNAUTHORIZED_CHAT',
      chatId: incomingChatId || undefined,
    };
  }

  const reply = await handleTelegramSlashCommand(text, deps);
  await sendFn(incomingChatId, reply);
  return { handled: true, chatId: incomingChatId };
}

export interface TelegramPollingLockPayload {
  pid: number;
  createdAtMs: number;
  createdAtUtc: string;
  updatedAtMs: number;
  updatedAtUtc: string;
  tokenFingerprint: string;
}

export interface TelegramLockAcquireResult {
  acquired: boolean;
  lockPath: string;
  recoveredStale?: boolean;
  holderPid?: number;
  reason?: string;
}

const DEFAULT_POLLER_LOCK_STALE_MS = 120_000;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export function isTelegramPollingEnabled(): boolean {
  const raw = process.env['TELEGRAM_POLLING_ENABLED']?.trim().toLowerCase();
  if (!raw) {
    return process.env['NODE_ENV'] !== 'production';
  }
  return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
}

function fingerprintToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Acquires an exclusive PID+timestamp lockfile for Telegram getUpdates polling.
 * Recovers automatically if an existing lock belongs to a dead PID or expired timestamp.
 */
export function acquireTelegramPollingLock(options: {
  workspaceRoot: string;
  dataDir?: string;
  token: string;
  staleMs?: number;
}): TelegramLockAcquireResult {
  const staleMs = options.staleMs ?? DEFAULT_POLLER_LOCK_STALE_MS;
  const store = createRunStore({
    workspaceRoot: options.workspaceRoot,
    dataDir: options.dataDir,
  });
  store.ensureDir();
  const lockPath = store.getFilePath('telegram-poller.lock');
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const payload: TelegramPollingLockPayload = {
    pid: process.pid,
    createdAtMs: now,
    createdAtUtc: nowIso,
    updatedAtMs: now,
    updatedAtUtc: nowIso,
    tokenFingerprint: fingerprintToken(options.token),
  };

  let recoveredStale = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      try {
        fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return {
        acquired: true,
        lockPath,
        recoveredStale,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw err;
      }

      let existing: Partial<TelegramPollingLockPayload> | null = null;
      let isStale = false;
      try {
        existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<TelegramPollingLockPayload>;
        const pid = typeof existing.pid === 'number' ? existing.pid : -1;
        const lastUpdated =
          typeof existing.updatedAtMs === 'number'
            ? existing.updatedAtMs
            : typeof existing.createdAtMs === 'number'
              ? existing.createdAtMs
              : 0;
        const expired = now - lastUpdated > staleMs;
        const dead = !isPidAlive(pid);
        isStale = dead || expired;
      } catch {
        const statAgeMs = Date.now() - fs.statSync(lockPath).mtimeMs;
        isStale = statAgeMs > 5_000;
      }

      if (isStale && attempt === 0) {
        try {
          fs.unlinkSync(lockPath);
          recoveredStale = true;
          continue;
        } catch {
          // Another process raced us
        }
      }

      return {
        acquired: false,
        lockPath,
        holderPid: typeof existing?.pid === 'number' ? existing.pid : undefined,
        reason: 'DUPLICATE_POLLER_LOCK_HELD',
      };
    }
  }

  return {
    acquired: false,
    lockPath,
    reason: 'DUPLICATE_POLLER_LOCK_HELD',
  };
}

export function touchTelegramPollingLock(lockPath: string, token: string): void {
  try {
    if (!fs.existsSync(lockPath)) {
      return;
    }
    const existing = JSON.parse(
      fs.readFileSync(lockPath, 'utf8'),
    ) as Partial<TelegramPollingLockPayload>;
    if (existing.pid !== process.pid) {
      return;
    }
    const now = Date.now();
    atomicWriteFileSync(
      lockPath,
      `${JSON.stringify(
        {
          pid: process.pid,
          createdAtMs: existing.createdAtMs ?? now,
          createdAtUtc: existing.createdAtUtc ?? new Date(now).toISOString(),
          updatedAtMs: now,
          updatedAtUtc: new Date(now).toISOString(),
          tokenFingerprint: fingerprintToken(token),
        } satisfies TelegramPollingLockPayload,
        null,
        2,
      )}\n`,
    );
  } catch {
    // Best-effort heartbeat
  }
}

export function releaseTelegramPollingLock(lockPath: string): void {
  try {
    if (!fs.existsSync(lockPath)) {
      return;
    }
    const existing = JSON.parse(
      fs.readFileSync(lockPath, 'utf8'),
    ) as Partial<TelegramPollingLockPayload>;
    if (existing.pid === process.pid) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Ignore cleanup errors on exit
  }
}

export function isTelegram409ConflictError(status: number, bodyOrMessage: string): boolean {
  return (
    status === 409 ||
    /\b409\b/i.test(bodyOrMessage) ||
    /terminated by other getUpdates request/i.test(bodyOrMessage)
  );
}

/**
 * Starts Telegram Bot API long-polling when TELEGRAM_POLLING_ENABLED allows it,
 * TELEGRAM_ALLOWED_CHAT_IDS is configured, and no duplicate poller holds the lock.
 * Security / Operational Note: ALWAYS use separate TELEGRAM_BOT_TOKEN values
 * for dev and production so polling never collides with 409 Conflict.
 */
export function startTelegramBotPolling(options: {
  workspaceRoot: string;
  dataDir?: string;
  abortSignal?: AbortSignal;
  fetchFn?: typeof globalThis.fetch;
  staleMs?: number;
}): { stop: () => void; lockPath: string } | null {
  if (!isTelegramPollingEnabled()) {
    console.log(
      '[VaultGuard Telegram] Long-polling disabled (set TELEGRAM_POLLING_ENABLED=true to enable).',
    );
    return null;
  }

  const token = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  const allowedChatIds = parseAllowedTelegramChatIds();

  if (!token) {
    return null;
  }

  if (allowedChatIds.size === 0) {
    console.warn(
      '[VaultGuard Telegram] Polling not started: TELEGRAM_ALLOWED_CHAT_IDS is empty or unset (strict allowlist required).',
    );
    return null;
  }

  const lockResult = acquireTelegramPollingLock({
    workspaceRoot: options.workspaceRoot,
    dataDir: options.dataDir,
    token,
    staleMs: options.staleMs,
  });

  if (!lockResult.acquired) {
    console.error(
      `[VaultGuard Telegram] FAIL-FAST DUPLICATE POLLER BLOCKED: lock ${path.basename(lockResult.lockPath)} is actively held by PID ${String(lockResult.holderPid ?? 'unknown')}. Stop the other poller, set TELEGRAM_POLLING_ENABLED=false, and ALWAYS use separate TELEGRAM_BOT_TOKEN values for dev and prod.`,
    );
    return null;
  }

  if (lockResult.recoveredStale) {
    console.warn(
      `[VaultGuard Telegram] Recovered stale polling lockfile at ${path.basename(lockResult.lockPath)}.`,
    );
  }

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const controller = new AbortController();
  const signal = options.abortSignal
    ? AbortSignal.any([controller.signal, options.abortSignal])
    : controller.signal;

  const runLoop = async (): Promise<void> => {
    let offset = 0;
    console.log('[VaultGuard Telegram] Two-way command bot long-polling started.');

    try {
      while (!signal.aborted) {
        try {
          touchTelegramPollingLock(lockResult.lockPath, token);
          const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}&allowed_updates=${encodeURIComponent(JSON.stringify(['message']))}`;
          const res = await fetchImpl(url, { signal });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            error_code?: number;
            description?: string;
            result?: TelegramUpdate[];
          } | null;

          const errDescription = data?.description ?? `Telegram getUpdates HTTP ${res.status}`;
          if (isTelegram409ConflictError(data?.error_code ?? res.status, errDescription)) {
            console.error(
              `[VaultGuard Telegram] FAIL-FAST 409 CONFLICT: ${errDescription}. Another poller is running with the same bot token. Use separate TELEGRAM_BOT_TOKEN values for dev and prod or set TELEGRAM_POLLING_ENABLED=false.`,
            );
            controller.abort();
            break;
          }

          if (!res.ok || !data?.ok) {
            throw new Error(errDescription);
          }

          const updates = Array.isArray(data.result) ? data.result : [];
          for (const update of updates) {
            offset = Math.max(offset, update.update_id + 1);
            const outcome = await processTelegramUpdate(update, allowedChatIds, {
              workspaceRoot: options.workspaceRoot,
            });
            if (!outcome.handled && outcome.reason === 'UNAUTHORIZED_CHAT') {
              console.warn(
                `[VaultGuard Telegram] Ignored command from unauthorized chat.id=${String(outcome.chatId ?? 'unknown')} (not in TELEGRAM_ALLOWED_CHAT_IDS).`,
              );
            }
          }
        } catch (err) {
          if (signal.aborted) {
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (isTelegram409ConflictError(0, msg)) {
            console.error(
              `[VaultGuard Telegram] FAIL-FAST 409 CONFLICT: ${msg}. Use separate TELEGRAM_BOT_TOKEN values for dev and prod.`,
            );
            controller.abort();
            break;
          }
          console.warn(`[VaultGuard Telegram] Polling error: ${msg}`);
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    } finally {
      releaseTelegramPollingLock(lockResult.lockPath);
      console.log('[VaultGuard Telegram] Long-polling stopped.');
    }
  };

  void runLoop();

  return {
    lockPath: lockResult.lockPath,
    stop: () => {
      controller.abort();
      releaseTelegramPollingLock(lockResult.lockPath);
    },
  };
}
