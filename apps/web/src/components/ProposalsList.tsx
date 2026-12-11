'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  SQUADS_BACKUP_APP_URL,
  type ConsoleProposalSummary,
  type HumanApproveExecuteResult,
  type OperatingMode,
  type PublicActionsMode,
} from '@/lib/consoleTypes';

const LOCKED_OPERATOR_TOOLTIP =
  'Operator token required — see demo video or run locally';
import { formatUtcTimestamp, getExplorerAddressUrl, shortenAddress } from '@/lib/formatters';

interface ProposalsListProps {
  mode: OperatingMode;
  multisigPda: string | null;
  proposals: ConsoleProposalSummary[];
  isDirectVaultOnly: boolean;
  proposalsNote: string | null;
  proposalsUnavailableReason?: string | null;
  proposalsRetryAfterMs?: number | null;
  proposalsLastGoodAtUtc?: string | null;
  isLoading: boolean;
  executingTxIndex: number | null;
  lastExecution: HumanApproveExecuteResult | null;
  onRefreshProposals: () => void;
  onExecuteAsHumans: (transactionIndex: number) => void;
  publicActions?: PublicActionsMode;
  operatorUnlocked?: boolean;
  devnetConfigured?: boolean;
}

export function ProposalsList({
  mode,
  multisigPda,
  proposals,
  isDirectVaultOnly,
  proposalsNote,
  proposalsUnavailableReason,
  proposalsRetryAfterMs,
  proposalsLastGoodAtUtc,
  isLoading,
  executingTxIndex,
  lastExecution,
  onRefreshProposals,
  onExecuteAsHumans,
  publicActions = 'full',
  operatorUnlocked = false,
  devnetConfigured = true,
}: ProposalsListProps) {
  const [copiedPda, setCopiedPda] = useState<string | null>(null);
  const isOperatorLocked = publicActions === 'readonly' && !operatorUnlocked;
  const activeCount = proposals.filter((p) => p.status === 'Active').length;

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPda(value);
      setTimeout(() => setCopiedPda((prev) => (prev === value ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <section className="vg-glass-panel p-5 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-[var(--vg-border-soft)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-lg font-bold text-[var(--vg-ink)]">
            Onchain Squads v4 Proposals ({mode === 'devnet' ? 'Devnet' : 'Mainnet'})
          </h2>
          <p className="mt-0.5 text-sm text-[var(--vg-ink-secondary)]">
            Live Proposal accounts, human approval counts, and embedded SPL Memo SHA-256 receipt
            proofs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={SQUADS_BACKUP_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="vg-btn-cream inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
          >
            <span>Inspect in backup.app.squads.so</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>

          <button
            type="button"
            onClick={onRefreshProposals}
            disabled={isLoading}
            className="vg-btn-cream inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Squads v4 Devnet Backup UI Guide */}
      <div className="vg-glass-subpanel mt-4 flex flex-col gap-2 px-3.5 py-2.5 text-xs text-[var(--vg-ink)] sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="font-bold">Squads v4 External Verification:</span> Open{' '}
          <a
            href={SQUADS_BACKUP_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono font-bold underline decoration-[var(--vg-border)] underline-offset-2"
          >
            backup.app.squads.so
          </a>{' '}
          {mode === 'devnet' ? (
            <>
              with Custom RPC{' '}
              <code className="vg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--vg-ink)]">
                https://api.devnet.solana.com
              </code>{' '}
              (do not use legacy devnet.squads.so, which is v3 only).
            </>
          ) : (
            <>with Mainnet RPC and paste your Multisig PDA.</>
          )}
        </div>
        {multisigPda ? (
          <button
            type="button"
            onClick={() => void handleCopy(multisigPda)}
            className="vg-btn-cream inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] font-semibold"
          >
            {copiedPda === multisigPda ? (
              <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>Copy Multisig PDA</span>
          </button>
        ) : null}
      </div>

      {/* Stale / Unavailable Proposals Banner */}
      {proposalsUnavailableReason ? (
        <div role="status" className="vg-status-block mt-4 border-2 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              {proposals.length > 0
                ? 'UNAVAILABLE — Showing Stale Proposals Snapshot'
                : 'UNAVAILABLE — Proposal Fetch Halted'}
            </span>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              {proposalsRetryAfterMs ? (
                <span className="vg-card px-2 py-0.5 text-[var(--vg-ink)]">
                  Retry in {Math.max(1, Math.ceil(proposalsRetryAfterMs / 1000))}s
                </span>
              ) : null}
              {proposalsLastGoodAtUtc ? (
                <span className="vg-card inline-flex items-center gap-1 px-2 py-0.5 text-[var(--vg-ink)]">
                  <Clock className="h-3 w-3" />
                  Last good: {formatUtcTimestamp(proposalsLastGoodAtUtc)}
                </span>
              ) : null}
            </div>
          </div>
          <p className="mt-1 font-normal">{proposalsUnavailableReason}</p>
        </div>
      ) : null}

      {/* Post 2/2 Human Execution Transaction Links */}
      {lastExecution ? (
        <div className="vg-status-pass mt-4 border-2 p-3.5 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              Proposal #{lastExecution.transactionIndex} Approved (2/2) &amp; Executed Onchain!
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {lastExecution.explorerApprove1Url ? (
              <a
                href={lastExecution.explorerApprove1Url}
                target="_blank"
                rel="noopener noreferrer"
                className="vg-btn-cream inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[11px] font-semibold"
              >
                <span>Signer 1 Approve Tx</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {lastExecution.explorerApprove2Url ? (
              <a
                href={lastExecution.explorerApprove2Url}
                target="_blank"
                rel="noopener noreferrer"
                className="vg-btn-cream inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[11px] font-semibold"
              >
                <span>Signer 2 Approve Tx</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            <a
              href={lastExecution.explorerExecuteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="vg-btn-mint inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[11px] font-bold"
            >
              <span>Vault Execute Tx</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      ) : null}

      {/* Proposals Table */}
      {isDirectVaultOnly ? (
        <div className="vg-card mt-4 p-4 text-xs text-[var(--vg-ink-secondary)]">
          {proposalsNote ??
            'Direct Vault PDA provided; enter a Squads v4 Multisig PDA to list onchain proposals.'}
        </div>
      ) : (
        <details
          data-collapsible-table="proposals"
          className="group mt-4 border-2 border-[var(--vg-border)] bg-[var(--vg-card)]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-[var(--vg-mint-soft)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] hover:bg-[var(--vg-subpanel)]">
            <span>
              Onchain Squads v4 Proposals Table ({proposals.length} proposal(s) · {activeCount}{' '}
              Active)
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <span>Expand / Collapse</span>
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <div className="overflow-x-auto border-t-2 border-[var(--vg-border)]">
            <table className="w-full min-w-[880px] text-left text-[13px]">
            <thead>
              <tr className="border-b-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
                <th className="px-3.5 py-2.5">Tx #</th>
                <th className="px-3.5 py-2.5">Proposal PDA</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5">Votes</th>
                <th className="px-3.5 py-2.5">Embedded Memo &amp; Onchain Txs</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--vg-border-soft)]">
              {proposals.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3.5 py-6 text-center text-[var(--vg-ink-muted)]">
                    {isLoading
                      ? 'Loading onchain Squads v4 proposals...'
                      : mode === 'devnet' && !devnetConfigured
                        ? 'Devnet sandbox is not initialized yet — run setup:devnet (npm run setup:devnet) or switch to Mainnet Read Mode.'
                        : 'No proposals found for this Multisig PDA.'}
                  </td>
                </tr>
              ) : (
                proposals.map((proposal) => {
                  const statusClass =
                    proposal.status === 'Executed'
                      ? 'vg-status-pass'
                      : proposal.status === 'Active'
                        ? 'vg-status-warn'
                        : proposal.status === 'Approved'
                          ? 'border border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]'
                          : proposal.status === 'Rejected' || proposal.status === 'Cancelled'
                            ? 'vg-status-block'
                            : 'border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] text-[var(--vg-ink-secondary)]';

                  const canExecuteDemo =
                    mode === 'devnet' &&
                    (proposal.status === 'Active' || proposal.status === 'Approved');
                  const isExecutingThis = executingTxIndex === proposal.transactionIndex;
                  const proposalExplorerHref =
                    proposal.explorerProposalUrl ||
                    getExplorerAddressUrl(proposal.proposalPda, mode);

                  return (
                    <tr key={proposal.proposalPda} className="hover:bg-[var(--vg-subpanel)]">
                      <td className="px-3.5 py-2.5 align-top font-mono font-bold text-[var(--vg-ink)]">
                        #{proposal.transactionIndex}
                      </td>
                      <td className="px-3.5 py-2.5 align-top font-mono text-[var(--vg-ink)]">
                        <div className="flex items-center gap-1.5">
                          <a
                            href={proposalExplorerHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold underline decoration-[var(--vg-border)] underline-offset-2"
                          >
                            <span>{shortenAddress(proposal.proposalPda, 6)}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleCopy(proposal.proposalPda)}
                            title="Copy Proposal PDA"
                            className="vg-btn-cream p-1"
                          >
                            {copiedPda === proposal.proposalPda ? (
                              <Check className="h-3 w-3 text-[var(--vg-pass-text)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                        {proposal.creator ? (
                          <div className="mt-0.5 text-[10px] text-[var(--vg-ink-muted)]">
                            by {shortenAddress(proposal.creator, 4)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3.5 py-2.5 align-top">
                        <span
                          className={`inline-flex px-2 py-0.5 text-[11px] font-bold ${statusClass}`}
                        >
                          {proposal.status}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 align-top font-mono font-semibold text-[var(--vg-ink)]">
                        <div className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3 text-[var(--vg-ink-secondary)]" />
                          <span>
                            {proposal.approvedCount} / {proposal.threshold}
                          </span>
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 align-top font-mono text-[11px]">
                        {proposal.memo ? (
                          <span className="inline-block border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-2 py-0.5 font-semibold text-[var(--vg-ink)]">
                            {proposal.memo}
                          </span>
                        ) : (
                          <span className="text-[var(--vg-ink-muted)]">—</span>
                        )}

                        {proposal.txSignatures && proposal.txSignatures.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {proposal.txSignatures.map((sigLink) => (
                              <a
                                key={sigLink.signature}
                                href={sigLink.explorerUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="vg-btn-cream inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold"
                              >
                                <span>
                                  {sigLink.label}: {shortenAddress(sigLink.signature, 4)}
                                </span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3.5 py-2.5 text-right align-top">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          {canExecuteDemo ? (
                            <button
                              type="button"
                              onClick={() => onExecuteAsHumans(proposal.transactionIndex)}
                              disabled={executingTxIndex !== null || isOperatorLocked}
                              title={
                                isOperatorLocked
                                  ? LOCKED_OPERATOR_TOOLTIP
                                  : 'Approve and execute on Devnet with 2/2 human demo signers'
                              }
                              className="vg-btn-mint inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <span>
                                {isExecutingThis
                                  ? 'Executing 2/2...'
                                  : 'Demo 2/2 Human Approve & Execute'}
                              </span>
                            </button>
                          ) : mode === 'mainnet' &&
                            (proposal.status === 'Active' || proposal.status === 'Approved') ? (
                            <button
                              type="button"
                              disabled
                              title="Read-only on Mainnet"
                              className="vg-btn-cream inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <span>Read-only on Mainnet</span>
                            </button>
                          ) : null}

                          <a
                            href={proposalExplorerHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="vg-btn-cream inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                          >
                            <span>Proposal PDA</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </details>
      )}
    </section>
  );
}
