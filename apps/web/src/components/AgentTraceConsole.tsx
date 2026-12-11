'use client';

import { useState } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  ExternalLink,
  History,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { TermTooltip } from '@/components/TermTooltip';
import type {
  ConsoleActionLogEntry,
  ConsoleProposalSummary,
  DaemonRunRecord,
  GuardrailProofResult,
  OperatingMode,
  PublicActionsMode,
  TreasuryEvaluationResult,
} from '@/lib/consoleTypes';

const LOCKED_OPERATOR_TOOLTIP =
  'Operator token required — see demo video or run locally';
const SETUP_DEVNET_TOOLTIP =
  'Devnet sandbox not configured — run npm run setup:devnet (setup:devnet) first';
import {
  formatUsd,
  formatUtcTimestamp,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  shortenAddress,
} from '@/lib/formatters';

interface AgentTraceConsoleProps {
  mode: OperatingMode;
  evaluation: TreasuryEvaluationResult | null;
  actionLogs: ConsoleActionLogEntry[];
  daemonRuns: DaemonRunRecord[];
  proposals: ConsoleProposalSummary[];
  guardrailProof: GuardrailProofResult | null;
  activeProposalTxIndex: number | null;
  isEvaluating: boolean;
  isProposing: boolean;
  isTestingGuardrail: boolean;
  isTestingTelegram: boolean;
  onRunPolicyCheck: () => void;
  onDraftProposal: () => void;
  onTestGuardrail: () => void;
  onSendTelegramPing: () => void;
  onRefreshRuns: () => void;
  onSelectReceiptId: (receiptId: string) => void;
  publicActions?: PublicActionsMode;
  operatorUnlocked?: boolean;
  devnetConfigured?: boolean;
}

function buildEntryExplorerLinks(
  entry: ConsoleActionLogEntry,
  mode: OperatingMode,
): Array<{ label: string; url: string }> {
  const result: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();

  const pushUnique = (label: string, url: string) => {
    if (!url || seenUrls.has(url)) {
      return;
    }
    seenUrls.add(url);
    result.push({ label, url });
  };

  if (entry.vaultTxSignature) {
    pushUnique(
      `VaultTx (${shortenAddress(entry.vaultTxSignature, 4)})`,
      getExplorerTxUrl(entry.vaultTxSignature, mode),
    );
  }
  if (entry.proposalSignature) {
    pushUnique(
      `ProposalCreate (${shortenAddress(entry.proposalSignature, 4)})`,
      getExplorerTxUrl(entry.proposalSignature, mode),
    );
  }
  if (entry.approve1Signature) {
    pushUnique(
      `Approve 1 (${shortenAddress(entry.approve1Signature, 4)})`,
      getExplorerTxUrl(entry.approve1Signature, mode),
    );
  }
  if (entry.approve2Signature) {
    pushUnique(
      `Approve 2 (${shortenAddress(entry.approve2Signature, 4)})`,
      getExplorerTxUrl(entry.approve2Signature, mode),
    );
  }
  if (entry.executeSignature) {
    pushUnique(
      `Execute (${shortenAddress(entry.executeSignature, 4)})`,
      getExplorerTxUrl(entry.executeSignature, mode),
    );
  }
  if (entry.proposalPda) {
    pushUnique(
      `Proposal PDA (${shortenAddress(entry.proposalPda, 4)})`,
      getExplorerAddressUrl(entry.proposalPda, mode),
    );
  }
  for (const link of entry.links ?? []) {
    pushUnique(link.label, link.url);
  }

  return result;
}

export function AgentTraceConsole({
  mode,
  evaluation,
  actionLogs,
  daemonRuns,
  proposals,
  guardrailProof,
  activeProposalTxIndex,
  isEvaluating,
  isProposing,
  isTestingGuardrail,
  isTestingTelegram,
  onRunPolicyCheck,
  onDraftProposal,
  onTestGuardrail,
  onSendTelegramPing,
  onRefreshRuns,
  onSelectReceiptId,
  publicActions = 'full',
  operatorUnlocked = false,
  devnetConfigured = true,
}: AgentTraceConsoleProps) {
  const [activeTab, setActiveTab] = useState<'live' | 'daemon'>('live');
  const brief = evaluation?.brief ?? null;
  const isOperatorLocked = publicActions === 'readonly' && !operatorUnlocked;
  const isDevnetUnconfigured = mode === 'devnet' && !devnetConfigured;

  const guardrailProposalPda =
    guardrailProof?.proposalPda ??
    (guardrailProof
      ? proposals.find((p) => p.transactionIndex === guardrailProof.transactionIndex)?.proposalPda
      : undefined) ??
    null;

  return (
    <section className="vg-glass-panel p-5 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-[var(--vg-border-soft)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--vg-ink)]" />
            <h2 className="text-lg font-bold text-[var(--vg-ink)]">
              Autonomous Agent Trace &amp; Onchain Execution Console
            </h2>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-1 text-sm text-[var(--vg-ink-secondary)]">
            <span>
              Monitor -&gt; Deterministic Reason -&gt; Initiate-Only Squads v4 Proposal &amp;
              Cryptographic Guardrail Proof.
            </span>
            <TermTooltip term="Initiate-only" label="Initiate-only" />
          </p>
        </div>

        {/* 3 Numbered Primary Action Buttons + Telegram Ping */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRunPolicyCheck}
            disabled={isEvaluating || isDevnetUnconfigured}
            title={
              isDevnetUnconfigured
                ? SETUP_DEVNET_TOOLTIP
                : 'Evaluate Vault 0 balances and policy compliance'
            }
            className="vg-btn-mint inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{isEvaluating ? '1. Running Policy Check...' : '1. Run Policy Check'}</span>
          </button>

          <button
            type="button"
            onClick={onDraftProposal}
            disabled={mode !== 'devnet' || isDevnetUnconfigured || isProposing || isOperatorLocked}
            title={
              mode !== 'devnet'
                ? 'Read-only on Mainnet'
                : isDevnetUnconfigured
                  ? SETUP_DEVNET_TOOLTIP
                  : isOperatorLocked
                    ? LOCKED_OPERATOR_TOOLTIP
                    : 'Draft Tranche 1 VaultTransaction + Proposal on Devnet using Initiate-only agent keypair'
            }
            className="vg-btn-ink inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {mode !== 'devnet'
                ? '2. Draft Proposal (Read-only on Mainnet)'
                : isDevnetUnconfigured
                  ? '2. Draft Proposal (run setup:devnet)'
                  : isProposing
                    ? '2. Drafting Proposal...'
                    : '2. Draft Tranche 1 Proposal'}
            </span>
          </button>

          <button
            type="button"
            onClick={onTestGuardrail}
            disabled={
              mode !== 'devnet' ||
              isDevnetUnconfigured ||
              isTestingGuardrail ||
              isOperatorLocked ||
              activeProposalTxIndex === null
            }
            title={
              mode !== 'devnet'
                ? 'Read-only on Mainnet'
                : isDevnetUnconfigured
                  ? SETUP_DEVNET_TOOLTIP
                  : isOperatorLocked
                    ? LOCKED_OPERATOR_TOOLTIP
                    : activeProposalTxIndex === null
                      ? 'Draft a proposal first (Step 2) — requires an Active Squads v4 proposal before testing agent self-approval.'
                      : `Attempt proposalApprove on Active Proposal #${activeProposalTxIndex} as Initiate-only agent`
            }
            className="vg-status-warn inline-flex items-center gap-1.5 border-2 px-3.5 py-2 text-xs font-bold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {mode !== 'devnet'
                ? '3. Self-Approval (Read-only on Mainnet)'
                : isDevnetUnconfigured
                  ? '3. Self-Approval (run setup:devnet)'
                  : isTestingGuardrail
                    ? '3. Testing Self-Approval...'
                    : '3. Test Agent Self-Approval'}
            </span>
          </button>

          <button
            type="button"
            onClick={onSendTelegramPing}
            disabled={isTestingTelegram || isOperatorLocked}
            title={
              isOperatorLocked
                ? LOCKED_OPERATOR_TOOLTIP
                : 'Send a test alert to the configured server-side Telegram bot chat'
            }
            className="vg-btn-cream inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Bell className="h-3.5 w-3.5" />
            <span>
              {isTestingTelegram ? 'Sending Telegram Ping...' : 'Send Test Telegram Ping'}
            </span>
          </button>
        </div>
      </div>

      {/* Deterministic Brief Summary */}
      {brief ? (
        <div className="vg-glass-subpanel mt-4 p-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs font-bold text-[var(--vg-ink)]">{brief.headline}</span>
            <span className="font-mono text-[11px] text-[var(--vg-ink-secondary)]">
              bundle:{brief.receiptBundleSha256.slice(0, 16)}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--vg-ink)]">{brief.summary}</p>
          {brief.citedReceiptIds.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[var(--vg-ink-secondary)]">
                Cited Receipts:
              </span>
              {brief.citedReceiptIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectReceiptId(id)}
                  className="vg-btn-cream px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                >
                  {id}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Onchain Guardrail Proof Result Card */}
      {guardrailProof ? (
        <div className="vg-status-pass mt-4 border-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                Cryptographic Onchain Guardrail Proven — Agent Self-Approval Rejected by Solana
              </span>
            </div>
            <span className="vg-card px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--vg-ink)]">
              {guardrailProof.errorName} (
              {guardrailProof.errorCode !== null ? `code ${guardrailProof.errorCode}` : 'no code'})
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 font-mono text-[11px] text-[var(--vg-ink)] sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center gap-1.5">
              <span>Agent:</span>
              <a
                href={getExplorerAddressUrl(guardrailProof.agentPubkey, 'devnet')}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold text-[var(--vg-pass-text)] underline decoration-[var(--vg-pass-border)] underline-offset-2"
              >
                <span>{shortenAddress(guardrailProof.agentPubkey, 6)}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="flex items-center gap-1.5">
              <span>Proposal:</span>
              {guardrailProposalPda ? (
                <a
                  href={getExplorerAddressUrl(guardrailProposalPda, 'devnet')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-[var(--vg-pass-text)] underline decoration-[var(--vg-pass-border)] underline-offset-2"
                >
                  <span>
                    #{guardrailProof.transactionIndex} ({shortenAddress(guardrailProposalPda, 4)})
                  </span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="font-bold">#{guardrailProof.transactionIndex}</span>
              )}
            </div>
            <div>
              Permissions Mask:{' '}
              <span className="font-bold text-[var(--vg-pass-text)]">
                {guardrailProof.permissionsMask} (Initiate={String(guardrailProof.hasInitiate)}, Vote=
                {String(guardrailProof.hasVote)}, Execute={String(guardrailProof.hasExecute)})
              </span>
            </div>
            <div>
              Verified:{' '}
              <span className="text-[var(--vg-ink-secondary)]">
                {formatUtcTimestamp(guardrailProof.verifiedAtUtc)}
              </span>
            </div>
          </div>

          <div className="mt-2 text-[11px] font-bold text-[var(--vg-pass-text)]">
            {guardrailProof.rejectionSummary ||
              `Rejected (${guardrailProof.preflightUsed ? 'preflight enabled' : 'preflight skipped'}) by ${guardrailProof.programId ?? 'unknown program'} with ${guardrailProof.errorName}${guardrailProof.errorCode !== null ? ` (code ${guardrailProof.errorCode})` : ''}.`}
          </div>

          <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[10px] text-[var(--vg-ink-secondary)]">
            <span>Program: {guardrailProof.programId ?? 'not present in logs'}</span>
            <span>Preflight: {guardrailProof.preflightUsed ? 'used' : 'skipped'}</span>
            <span>
              Stage: {guardrailProof.rejectedInPreflight ? 'preflight simulation' : 'onchain tx'}
            </span>
          </div>

          <div className="vg-card mt-2 p-2.5 font-mono text-[11px] text-[var(--vg-ink)]">
            <div>{guardrailProof.errorMessage}</div>
            {guardrailProof.logs.length > 0 ? (
              <pre className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap text-[10px] text-[var(--vg-ink-secondary)]">
                {guardrailProof.logs.join('\n')}
              </pre>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Trace Tabs */}
      <div className="mt-4 flex items-center justify-between border-b border-[var(--vg-border-soft)] pb-2.5">
        <div className="inline-flex border border-[var(--vg-border)] bg-[var(--vg-bg)] p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('live')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold transition ${
              activeTab === 'live'
                ? 'bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                : 'text-[var(--vg-ink-secondary)] hover:bg-[var(--vg-mint-soft)] hover:text-[var(--vg-ink)]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Live Execution Trace ({actionLogs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('daemon')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold transition ${
              activeTab === 'daemon'
                ? 'bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                : 'text-[var(--vg-ink-secondary)] hover:bg-[var(--vg-mint-soft)] hover:text-[var(--vg-ink)]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Daemon Run History ({daemonRuns.length})</span>
          </button>
        </div>

        {activeTab === 'daemon' ? (
          <button
            type="button"
            onClick={onRefreshRuns}
            className="vg-btn-cream inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Reload JSONL</span>
          </button>
        ) : null}
      </div>

      {/* Tab Body */}
      {activeTab === 'live' ? (
        <div className="mt-3 space-y-2.5">
          {actionLogs.length === 0 ? (
            <div className="vg-card p-4 text-center text-xs text-[var(--vg-ink-muted)]">
              No execution traces recorded in this session yet.
            </div>
          ) : (
            actionLogs.map((entry) => {
              const statusBadge =
                entry.status === 'OK'
                  ? 'vg-status-pass'
                  : entry.status === 'SKIPPED' || entry.status === 'WARN'
                    ? 'vg-status-warn'
                    : 'vg-status-block';

              const explorerLinks = buildEntryExplorerLinks(entry, entry.mode ?? mode);

              return (
                <div key={entry.id} className="vg-card p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusBadge}`}
                      >
                        {entry.status}
                      </span>
                      <span className="font-bold text-[var(--vg-ink)]">{entry.title}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--vg-ink-muted)]">
                      {formatUtcTimestamp(entry.timestampUtc)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[var(--vg-ink-secondary)]">{entry.detail}</p>

                  {entry.steps.length > 0 ? (
                    <div className="mt-2.5 space-y-1 border-t border-[var(--vg-border-soft)] pt-2">
                      {entry.steps.map((step, i) => (
                        <div
                          key={`${entry.id}-${step.step}-${i}`}
                          className="flex flex-col justify-between gap-1 font-mono text-[11px] sm:flex-row sm:items-center"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-[var(--vg-ink-muted)]">[{step.status}]</span>
                            <span className="font-bold text-[var(--vg-ink)]">{step.step}:</span>
                            <span className="text-[var(--vg-ink-secondary)]">{step.detail}</span>
                          </div>
                          <span className="shrink-0 text-[var(--vg-ink-muted)]">
                            {step.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {explorerLinks.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {explorerLinks.map((link) => (
                        <a
                          key={link.url}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="vg-btn-cream inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-semibold"
                        >
                          <span>{link.label}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2.5">
          {daemonRuns.length === 0 ? (
            <div className="vg-card p-4 text-center text-xs text-[var(--vg-ink-muted)]">
              No daemon JSONL records found in{' '}
              <code className="font-mono">data/runtime/runs.jsonl</code>.
            </div>
          ) : (
            daemonRuns.map((run) => {
              const outcomeBadge =
                run.outcomeStatus === 'COMPLIANT' || run.outcomeStatus === 'PROPOSED'
                  ? 'vg-status-pass'
                  : run.outcomeStatus === 'SKIPPED_COOLDOWN'
                    ? 'vg-status-warn'
                    : 'vg-status-block';

              return (
                <div key={run.runId} className="vg-card p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 font-mono text-[10px] font-bold ${outcomeBadge}`}
                      >
                        {run.outcomeStatus}
                      </span>
                      <span className="font-mono font-semibold text-[var(--vg-ink)]">
                        {run.runId}
                      </span>
                      {run.overallPolicyStatus ? (
                        <span className="font-mono text-[11px] text-[var(--vg-ink-secondary)]">
                          policy={run.overallPolicyStatus}
                        </span>
                      ) : null}
                    </div>
                    <span className="font-mono text-[11px] text-[var(--vg-ink-muted)]">
                      {formatUtcTimestamp(run.timestampUtc)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--vg-ink)]">
                    <span>Paper: {formatUsd(run.paperTotalUsd)}</span>
                    <span>Realizable: {formatUsd(run.realizableTotalUsd)}</span>
                    <span>Haircut: {formatUsd(run.liquidityHaircutUsd)}</span>
                    <span>Receipts: {run.receiptCount}</span>
                    {run.proposal ? (
                      <span className="font-bold text-[var(--vg-pass-text)]">
                        Drafted #{run.proposal.transactionIndex} ({run.proposal.memoTag})
                      </span>
                    ) : run.cooldown.inCooldown ? (
                      <span className="font-bold text-[var(--vg-warn-text)]">
                        Cooldown: Active #{String(run.cooldown.existingTransactionIndex ?? '?')}
                      </span>
                    ) : null}
                  </div>

                  {run.proposal ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <a
                        href={getExplorerAddressUrl(run.proposal.proposalPda, 'devnet')}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="vg-btn-cream inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-semibold"
                      >
                        <span>Proposal PDA ({shortenAddress(run.proposal.proposalPda, 4)})</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {run.proposal.vaultTxSignature ? (
                        <a
                          href={getExplorerTxUrl(run.proposal.vaultTxSignature, 'devnet')}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="vg-btn-cream inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-semibold"
                        >
                          <span>VaultTx ({shortenAddress(run.proposal.vaultTxSignature, 4)})</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                      {run.proposal.proposalSignature ? (
                        <a
                          href={getExplorerTxUrl(run.proposal.proposalSignature, 'devnet')}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="vg-btn-cream inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-semibold"
                        >
                          <span>
                            ProposalCreate ({shortenAddress(run.proposal.proposalSignature, 4)})
                          </span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                    </div>
                  ) : null}

                  {run.errorMessage ? (
                    <div className="mt-1.5 font-mono text-[11px] text-[var(--vg-block-text)]">
                      {run.errorMessage}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
