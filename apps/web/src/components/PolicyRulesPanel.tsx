'use client';

import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  FileCode2,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { TermTooltip } from '@/components/TermTooltip';
import type {
  OperatingMode,
  PolicyConfig,
  PolicyRuleResult,
  TreasuryEvaluationResult,
  UnsignedProposalPreview,
} from '@/lib/consoleTypes';
import { formatPct, formatTokenAmount, formatUsd, shortenAddress } from '@/lib/formatters';

interface PolicyRulesPanelProps {
  evaluation: TreasuryEvaluationResult | null;
  unsignedProposalPreview: UnsignedProposalPreview | null;
  mode: OperatingMode;
  onSelectReceiptId: (receiptId: string) => void;
}

function formatRuleActualThreshold(
  rule: PolicyRuleResult,
  policy?: PolicyConfig,
): { actual: string; threshold: string } {
  if (rule.ruleId === 'EXIT_RISK') {
    const top10Max = policy?.maxTop10HolderPct ?? 60;
    const gtMin = policy?.minGtScore ?? 40;
    const actual =
      rule.actualValue !== null
        ? rule.unit === 'percent'
          ? `${rule.actualValue.toFixed(2)}%`
          : rule.actualValue.toFixed(1)
        : 'N/A';
    return {
      actual,
      threshold:
        rule.status === 'EXEMPT'
          ? `Exempt (Top10 <= ${top10Max.toFixed(1)}% · GT >= ${gtMin.toFixed(0)})`
          : `Top10 <= ${top10Max.toFixed(1)}% · GT >= ${gtMin.toFixed(0)}`,
    };
  }

  switch (rule.unit) {
    case 'months':
      return {
        actual: rule.actualValue !== null ? `${rule.actualValue.toFixed(2)} mo` : 'N/A',
        threshold: `>= ${rule.thresholdValue.toFixed(1)} mo`,
      };
    case 'ratio':
      return {
        actual: rule.actualValue !== null ? `${(rule.actualValue * 100).toFixed(2)}%` : 'N/A',
        threshold: `<= ${(rule.thresholdValue * 100).toFixed(2)}%`,
      };
    case 'usd':
      return {
        actual: rule.actualValue !== null ? formatUsd(rule.actualValue, 0) : 'N/A',
        threshold: `>= ${formatUsd(rule.thresholdValue, 0)}`,
      };
    case 'percent':
      return {
        actual: rule.actualValue !== null ? `${rule.actualValue.toFixed(2)}%` : 'N/A',
        threshold: `<= ${rule.thresholdValue.toFixed(1)}%`,
      };
    case 'score':
      return {
        actual: rule.actualValue !== null ? rule.actualValue.toFixed(1) : 'N/A',
        threshold: `>= ${rule.thresholdValue.toFixed(1)}`,
      };
  }
}

export function PolicyRulesPanel({
  evaluation,
  unsignedProposalPreview,
  mode,
  onSelectReceiptId,
}: PolicyRulesPanelProps) {
  const policy = evaluation?.policy;
  const rules = evaluation?.policyEvaluation.rules ?? [];
  const trancheSummary = evaluation?.trancheSummary ?? null;
  const volatileAssets = evaluation?.valuation.assets.filter((a) => !a.isStablecoin) ?? [];
  const brokenRulesCount = rules.filter(
    (r) => r.status === 'BREACH' || r.status === 'BLOCKED' || r.status === 'UNVERIFIED',
  ).length;

  return (
    <section className="vg-glass-panel p-5 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-[var(--vg-border-soft)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex flex-wrap items-center text-lg font-bold text-[var(--vg-ink)]">
            <span>Deterministic Policy Rules &amp; Liquidity-Safe Tranche Plan</span>
            <TermTooltip term="Tranche" label="Tranche" />
          </h2>
          <p className="mt-0.5 text-sm text-[var(--vg-ink-secondary)]">
            All thresholds evaluated in pure TypeScript with SHA-256 CoinGecko DataReceipt
            citations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="vg-mint-surface px-2.5 py-1 text-[var(--vg-ink)]">
            Max Impact / Tranche:{' '}
            <strong>{policy ? formatPct(policy.maxImpactPerTranche * 100) : '1.50%'}</strong>
          </span>
          <span className="vg-mint-surface px-2.5 py-1 text-[var(--vg-ink)]">
            Effective Daily Vol:{' '}
            <strong>
              min(24h, 7d Median) ·{' '}
              {policy ? formatPct(policy.maxDailyVolumeShare * 100) : '5.00%'} cap
            </strong>
          </span>
        </div>
      </div>

      {/* Policy Guardrail Strip: 6 Core Controls */}
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            <span>Min Stable Runway</span>
            <TermTooltip term="Stablecoin Runway" label="Stablecoin Runway" />
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            {policy ? `${policy.minStableRunwayMonths.toFixed(1)} mo` : '6.0 mo'}
          </div>
        </div>
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            Max Volatile Weight
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            {policy ? formatPct(policy.maxSingleVolatileWeight * 100, 1) : '35.0%'}
          </div>
        </div>
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            <span>EXIT_RISK Gate</span>
            <TermTooltip term="EXIT_RISK" label="EXIT_RISK" />
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            GT&gt;={policy?.minGtScore ?? 40} · Top10&lt;={policy?.maxTop10HolderPct ?? 60}%
          </div>
        </div>
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            <span>PRICE_DIVERGENCE</span>
            <TermTooltip term="Price Divergence" label="Price Divergence" />
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            &lt;= {formatPct((policy?.maxSpotPoolDivergencePct ?? 0.05) * 100, 1)}
          </div>
        </div>
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            <span>Max Impact / Tranche</span>
            <TermTooltip term="Tranche" label="Tranche" />
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            {policy ? formatPct(policy.maxImpactPerTranche * 100) : '1.50%'}
          </div>
        </div>
        <div className="vg-glass-subpanel px-3 py-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-secondary)]">
            Effective Daily Vol
          </div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--vg-ink)]">
            min(24h, 7d Med)
          </div>
        </div>
      </div>

      {/* Rules Table (Collapsed by Default) */}
      <details
        data-collapsible-table="policy-rules"
        className="group mt-4 border-2 border-[var(--vg-border)] bg-[var(--vg-card)]"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-[var(--vg-mint-soft)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] hover:bg-[var(--vg-subpanel)]">
          <span>
            Policy Rules Table ({rules.length} checks · {brokenRulesCount} broken)
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <span>Expand / Collapse</span>
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="overflow-x-auto border-t-2 border-[var(--vg-border)]">
          <table className="w-full min-w-[760px] text-left text-[13px]">
          <thead>
            <tr className="border-b-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
              <th className="px-3.5 py-2.5">Policy Rule</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5 text-right">Actual</th>
              <th className="px-3.5 py-2.5 text-right">Threshold</th>
              <th className="px-3.5 py-2.5">Deterministic Finding &amp; Receipts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--vg-border-soft)]">
            {rules.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3.5 py-6 text-center text-[var(--vg-ink-muted)]">
                  Run a policy evaluation to inspect deterministic rules.
                </td>
              </tr>
            ) : (
              rules.map((rule, idx) => {
                const { actual, threshold } = formatRuleActualThreshold(rule, policy);
                const badgeClass =
                  rule.status === 'PASS'
                    ? 'vg-status-pass'
                    : rule.status === 'EXEMPT'
                      ? 'vg-mint-surface text-[var(--vg-ink)]'
                      : rule.status === 'BREACH'
                        ? 'vg-status-warn'
                        : 'vg-status-block';

                return (
                  <tr
                    key={`${rule.ruleId}-${rule.assetMint ?? 'global'}-${idx}`}
                    className="hover:bg-[var(--vg-subpanel)]"
                  >
                    <td className="px-3.5 py-2.5 align-top">
                      <div className="font-bold text-[var(--vg-ink)]">{rule.label}</div>
                      <div className="mt-0.5 font-mono text-[10px] text-[var(--vg-ink-muted)]">
                        {rule.ruleId}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${badgeClass}`}
                      >
                        {rule.status === 'PASS' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : rule.status === 'EXEMPT' ? (
                          <Info className="h-3 w-3" />
                        ) : rule.status === 'UNVERIFIED' ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : rule.status === 'BLOCKED' ? (
                          <Ban className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        <span>{rule.status}</span>
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono font-semibold text-[var(--vg-ink)]">
                      {actual}
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono text-[var(--vg-ink-secondary)]">
                      {threshold}
                    </td>
                    <td className="px-3.5 py-2.5 align-top text-[var(--vg-ink)]">
                      <div>{rule.detail}</div>
                      {rule.citedReceiptIds && rule.citedReceiptIds.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {rule.citedReceiptIds.map((id) => (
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
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
      </details>

      {/* Effective Daily Volume Basis Breakdown */}
      {volatileAssets.length > 0 ? (
        <div className="vg-mint-surface mt-4 flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-xs">
          <span className="font-bold text-[var(--vg-ink)]">
            Effective Daily Volume Basis = min(24h Vol, 7d Median Daily Vol):
          </span>
          {volatileAssets.map((asset) => (
            <span
              key={asset.mint}
              className="vg-card inline-flex items-center gap-1.5 px-2 py-0.5 font-mono text-[11px] text-[var(--vg-ink)]"
            >
              <strong>{asset.symbol}</strong>
              <span className="text-[var(--vg-ink-muted)]">
                24h={formatUsd(asset.poolVolume24hUsd, 0)} | 7dMed=
                {asset.medianDailyVolume7dUsd !== undefined
                  ? formatUsd(asset.medianDailyVolume7dUsd, 0)
                  : 'N/A'}
              </span>
              <span className="text-[var(--vg-ink-secondary)]">-&gt;</span>
              <span className="font-bold text-[var(--vg-pass-text)]">
                {formatUsd(asset.effectiveDailyVolumeUsd, 0)} ({asset.volumeBasis})
              </span>
            </span>
          ))}
        </div>
      ) : null}

      {/* Naive vs. Tranched Slippage Savings Table */}
      <div className="mt-5">
        <div className="mb-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-bold text-[var(--vg-ink)]">
            Naive Single-Shot vs. Liquidity-Safe Tranche Plan
          </h3>
          {trancheSummary && trancheSummary.totalTargetTrimUsd > 0 ? (
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
              <span className="text-[var(--vg-ink-secondary)]">
                Naive Loss:{' '}
                <strong className="text-[var(--vg-block-text)]">
                  {formatUsd(trancheSummary.totalNaiveSlippageUsd)}
                </strong>
              </span>
              <span className="text-[var(--vg-ink-secondary)]">
                Tranched Loss:{' '}
                <strong className="text-[var(--vg-ink)]">
                  {formatUsd(trancheSummary.totalTranchedSlippageUsd)}
                </strong>
              </span>
              <span className="border-2 border-[var(--vg-border)] bg-[var(--vg-mint-accent)] px-2 py-0.5 font-bold text-[var(--vg-mint-ink)]">
                Slippage Saved: {formatUsd(trancheSummary.totalSlippageSavedUsd)}
              </span>
            </div>
          ) : null}
        </div>

        <details
          data-collapsible-table="tranche-plan"
          className="group border-2 border-[var(--vg-border)] bg-[var(--vg-card)]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-[var(--vg-mint-soft)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] hover:bg-[var(--vg-subpanel)]">
            <span>
              Tranche Exit Plan Table ({trancheSummary?.plans.length ?? 0} asset plan(s))
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <span>Expand / Collapse</span>
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <div className="overflow-x-auto border-t-2 border-[var(--vg-border)]">
            <table className="w-full min-w-[780px] text-left text-[13px]">
            <thead>
              <tr className="border-b-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)]">
                <th className="px-3.5 py-2.5">Asset &amp; Target Trim</th>
                <th className="px-3.5 py-2.5 text-right">
                  Quote Reserve (R<sub>i</sub>)
                </th>
                <th className="px-3.5 py-2.5 text-right">Naive Single-Shot</th>
                <th className="px-3.5 py-2.5 text-right">Tranche Plan</th>
                <th className="px-3.5 py-2.5 text-right">Tranched Loss</th>
                <th className="px-3.5 py-2.5 text-right">Slippage Saved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--vg-border-soft)]">
              {!trancheSummary || trancheSummary.plans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3.5 py-5 text-center text-[var(--vg-ink-muted)]">
                    No rebalance trim required under current treasury balances and policy rules.
                  </td>
                </tr>
              ) : (
                trancheSummary.plans.map((plan) => {
                  const firstTranche = plan.tranches[0];
                  return (
                    <tr key={plan.mint} className="hover:bg-[var(--vg-subpanel)]">
                      <td className="px-3.5 py-2.5">
                        <div className="font-bold text-[var(--vg-ink)]">{plan.symbol}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--vg-ink-secondary)]">
                          {formatUsd(plan.targetTrimUsd)} ({formatTokenAmount(plan.targetTrimTokens)}{' '}
                          {plan.symbol})
                        </div>
                        {plan.citedReceiptIds && plan.citedReceiptIds.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {plan.citedReceiptIds.map((id) => (
                              <button
                                key={`plan-${plan.mint}-${id}`}
                                type="button"
                                onClick={() => onSelectReceiptId(id)}
                                className="vg-btn-cream px-1.5 py-0.5 font-mono text-[9px] font-semibold"
                              >
                                {id}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono text-[var(--vg-ink)]">
                        <div>{formatUsd(plan.quoteReserveUsd, 0)}</div>
                        <div className="text-[10px] text-[var(--vg-ink-muted)]">
                          {plan.volumeBasis}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono">
                        <div
                          className={
                            plan.naiveBlockedByImpact
                              ? 'font-bold text-[var(--vg-block-text)]'
                              : 'text-[var(--vg-ink)]'
                          }
                        >
                          {formatPct(plan.naiveImpactPct)} impact
                          {plan.naiveBlockedByImpact ? ' (OVER CAP)' : ''}
                        </div>
                        <div className="text-[11px] text-[var(--vg-ink-secondary)]">
                          {formatUsd(plan.naiveSlippageUsd)} loss
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono">
                        {plan.blocked ? (
                          <span className="vg-status-block inline-flex px-2 py-0.5 text-[11px] font-bold">
                            {plan.blockReason ?? 'BLOCKED'}
                          </span>
                        ) : (
                          <div>
                            <div className="font-semibold text-[var(--vg-ink)]">
                              {plan.trancheCount} tranche{plan.trancheCount === 1 ? '' : 's'} (max{' '}
                              {formatPct(plan.maxTrancheImpactPct)})
                            </div>
                            <div className="text-[10px] text-[var(--vg-ink-secondary)]">
                              T1: {formatUsd(firstTranche?.usdAmount ?? 0)} (
                              {formatTokenAmount(firstTranche?.tokenAmount ?? 0)} {plan.symbol})
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[var(--vg-ink)]">
                        {plan.blocked ? '—' : formatUsd(plan.tranchedSlippageUsd)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-bold text-[var(--vg-pass-text)]">
                        {plan.blocked ? 'BLOCKED' : formatUsd(plan.slippageSavedUsd)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </details>
      </div>

      {/* Mainnet Read Mode Unsigned Proposal Preview */}
      {mode === 'mainnet' && unsignedProposalPreview ? (
        <div className="vg-glass-subpanel mt-5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vg-border-soft)] pb-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--vg-ink)]">
              <FileCode2 className="h-4 w-4" />
              <span>
                Mainnet Read-Only Unsigned Proposal Preview ({unsignedProposalPreview.assetSymbol}{' '}
                Tranche {unsignedProposalPreview.trancheNumber}/
                {unsignedProposalPreview.totalTranches})
              </span>
            </div>
            <span className="vg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--vg-ink)]">
              {unsignedProposalPreview.memoTag}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            <div className="font-mono text-[var(--vg-ink-secondary)]">
              Vault 0:{' '}
              <span className="font-semibold text-[var(--vg-ink)]">
                {shortenAddress(unsignedProposalPreview.vaultPda, 8)}
              </span>
            </div>
            <div className="font-mono text-[var(--vg-ink-secondary)]">
              Token Amount:{' '}
              <span className="font-semibold text-[var(--vg-ink)]">
                {formatTokenAmount(unsignedProposalPreview.tokenAmount)}{' '}
                {unsignedProposalPreview.assetSymbol}
              </span>
            </div>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {unsignedProposalPreview.instructions.map((ix, i) => (
              <div
                key={`${ix.programId}-${i}`}
                className="vg-card flex flex-col justify-between gap-1 px-3 py-1.5 font-mono text-[11px] sm:flex-row sm:items-center"
              >
                <span className="font-semibold text-[var(--vg-ink)]">
                  #{i + 1} {ix.description}
                </span>
                <span className="text-[var(--vg-ink-muted)]">{shortenAddress(ix.programId, 6)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
