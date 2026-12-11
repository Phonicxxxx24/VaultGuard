'use client';

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Layers,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import { TermTooltip } from '@/components/TermTooltip';
import type { OperatingMode, TreasuryEvaluationResult } from '@/lib/consoleTypes';
import {
  formatMonths,
  formatPct,
  formatPriceUsd,
  formatTokenAmount,
  formatUsd,
  formatUtcTimestamp,
  shortenAddress,
} from '@/lib/formatters';

interface RunwayRealityCardProps {
  evaluation: TreasuryEvaluationResult | null;
  poolNamesByMint: Record<string, string>;
  unavailableReason: string | null;
  unavailableEndpoint: string | null;
  unavailableRetryAfterMs?: number | null;
  isStale?: boolean;
  lastGoodAtUtc?: string | null;
  isLoading: boolean;
  mode: OperatingMode;
  onSelectReceiptId?: (receiptId: string) => void;
}

function ReceiptChipsRow({
  receiptIds,
  onSelectReceiptId,
}: {
  receiptIds: readonly string[];
  onSelectReceiptId?: (receiptId: string) => void;
}) {
  if (receiptIds.length === 0) {
    return null;
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {receiptIds.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelectReceiptId?.(id)}
          className="vg-btn-cream px-1.5 py-0.5 font-mono text-[10px] font-semibold"
          title={`Inspect DataReceipt ${id}`}
        >
          {id}
        </button>
      ))}
    </div>
  );
}

export function RunwayRealityCard({
  evaluation,
  poolNamesByMint,
  unavailableReason,
  unavailableEndpoint,
  unavailableRetryAfterMs,
  isStale = false,
  lastGoodAtUtc,
  isLoading,
  mode,
  onSelectReceiptId,
}: RunwayRealityCardProps) {
  const staleBanner = unavailableReason ? (
    <div
      role="status"
      data-testid="stale-unavailable-banner"
      className="vg-status-block mb-4 border-2 p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold uppercase tracking-wide">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {isStale || evaluation
              ? 'UNAVAILABLE — Showing Stale Last-Good Snapshot'
              : 'UNAVAILABLE — Live Valuation Halted'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          {unavailableRetryAfterMs ? (
            <span className="vg-card px-2 py-0.5 font-semibold text-[var(--vg-ink)]">
              Retry in {Math.max(1, Math.ceil(unavailableRetryAfterMs / 1000))}s (
              {unavailableRetryAfterMs}ms)
            </span>
          ) : null}
          {lastGoodAtUtc ? (
            <span className="vg-card inline-flex items-center gap-1 px-2 py-0.5 font-semibold text-[var(--vg-ink)]">
              <Clock className="h-3 w-3" />
              Last good: {formatUtcTimestamp(lastGoodAtUtc)}
            </span>
          ) : null}
        </div>
      </div>
      <div className="mt-1.5 font-mono font-semibold">
        Endpoint: {unavailableEndpoint ?? 'upstream'}
      </div>
      <p className="mt-1">{unavailableReason}</p>
    </div>
  ) : null;

  if (unavailableReason && !evaluation) {
    return (
      <section className="vg-glass-panel p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[var(--vg-ink)]">
              Treasury Runway Reality &amp; Valuation
            </h2>
            <p className="mt-1 text-xs text-[var(--vg-ink-secondary)]">
              Zero fabricated numbers: live valuation halted until upstream source recovers.
            </p>
          </div>
          <span className="vg-status-block inline-flex items-center gap-1.5 border-2 px-3 py-1 text-xs font-bold uppercase tracking-wide">
            <AlertTriangle className="h-3.5 w-3.5" />
            UNAVAILABLE
          </span>
        </div>
        <div className="mt-4">{staleBanner}</div>
      </section>
    );
  }

  const valuation = evaluation?.valuation ?? null;
  const policyEval = evaluation?.policyEvaluation ?? null;
  const overallStatus = policyEval?.overallStatus ?? null;

  const statusPill =
    overallStatus === 'COMPLIANT'
      ? {
          label: 'HEALTHY',
          className: 'border-[var(--vg-border)] bg-[var(--vg-mint-accent)] text-[var(--vg-mint-ink)]',
          icon: <CheckCircle2 className="h-3.5 w-3.5" />,
        }
      : overallStatus === 'BLOCKED'
        ? {
            label: 'BREACH · EXIT BLOCKED',
            className: 'vg-status-block',
            icon: <ShieldAlert className="h-3.5 w-3.5" />,
          }
        : overallStatus === 'BREACH'
          ? {
              label: 'BREACH',
              className: 'vg-status-warn',
              icon: <AlertTriangle className="h-3.5 w-3.5" />,
            }
          : {
              label: isLoading ? 'EVALUATING' : 'PENDING',
              className:
                'border-[var(--vg-border-soft)] bg-[var(--vg-subpanel)] text-[var(--vg-ink-secondary)]',
              icon: <Layers className="h-3.5 w-3.5" />,
            };

  const realizablePct =
    valuation && valuation.paperTotalUsd > 0
      ? (valuation.realizableTotalUsd / valuation.paperTotalUsd) * 100
      : null;

  const paperReceiptIds =
    policyEval?.paperRunwayReceiptIds && policyEval.paperRunwayReceiptIds.length > 0
      ? policyEval.paperRunwayReceiptIds
      : (valuation?.paperTotalReceiptIds ?? []);
  const realizableReceiptIds =
    policyEval?.realizableRunwayReceiptIds && policyEval.realizableRunwayReceiptIds.length > 0
      ? policyEval.realizableRunwayReceiptIds
      : (valuation?.realizableTotalReceiptIds ?? []);
  const haircutReceiptIds = valuation?.liquidityHaircutReceiptIds ?? [];

  return (
    <section className="vg-glass-panel p-5 sm:p-6">
      {staleBanner}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-[var(--vg-ink)]">
            Treasury Runway Reality &amp; Liquidity Haircut
          </h2>
          <p className="mt-0.5 text-sm text-[var(--vg-ink-secondary)]">
            Paper valuation (<span className="font-mono font-semibold">q × p</span>) compared
            against 50/50 constant-product AMM realizable exit depth across Vault 0 holdings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isStale || unavailableReason ? (
            <span className="vg-status-warn border px-2.5 py-1 font-mono text-xs font-bold uppercase">
              STALE
            </span>
          ) : null}
          {policyEval ? (
            <span className="border border-[var(--vg-border-soft)] bg-[var(--vg-bg)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--vg-ink-secondary)]">
              Burn: {formatUsd(policyEval.monthlyBurnUsd, 0)}/mo
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <span
              data-mode={mode}
              className={`inline-flex items-center gap-1.5 border-2 px-3 py-1 text-xs font-bold tracking-wide ${statusPill.className}`}
            >
              {statusPill.icon}
              <span>{statusPill.label}</span>
            </span>
            <TermTooltip term="BREACH" label="BREACH" />
          </span>
        </div>
      </div>

      {/* 3 Primary KPI Metric Cards */}
      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Card 1: Paper Runway */}
        <div className="border-2 border-[var(--vg-border)] bg-[var(--vg-card)] p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--vg-ink-secondary)] sm:text-sm">
            <span>Paper Runway</span>
            <span className="font-mono text-xs text-[var(--vg-ink-muted)]">q × p (Spot)</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--vg-ink)] sm:text-3xl">
            {policyEval ? formatMonths(policyEval.paperRunwayMonths) : '—'}
          </div>
          <div className="mt-3 flex flex-col gap-1.5 border-t border-[var(--vg-border-soft)] pt-2.5 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--vg-ink-secondary)]">Paper Total Value</span>
              <span className="font-mono font-bold text-[var(--vg-ink)]">
                {valuation ? formatUsd(valuation.paperTotalUsd) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center text-[var(--vg-ink-secondary)]">
                <span>Stablecoin Runway</span>
                <TermTooltip term="Stablecoin Runway" label="Stablecoin Runway" />
              </span>
              <span className="font-mono font-semibold text-[var(--vg-ink)]">
                {policyEval ? formatMonths(policyEval.stableRunwayMonths) : '—'} (
                {valuation ? formatUsd(valuation.stablePaperUsd, 0) : '—'})
              </span>
            </div>
            {paperReceiptIds.length > 0 ? (
              <div className="pt-1">
                <div className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-muted)]">
                  <span>Input Receipts</span>
                  <TermTooltip term="Receipt" label="Receipt" />
                </div>
                <ReceiptChipsRow
                  receiptIds={paperReceiptIds}
                  onSelectReceiptId={onSelectReceiptId}
                />
              </div>
            ) : null}
          </div>
        </div>

        {/* Card 2: Realizable Liquidity-Adjusted Runway */}
        <div className="border-2 border-[var(--vg-border)] bg-[var(--vg-mint-soft)] p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--vg-ink)] sm:text-sm">
            <span className="inline-flex items-center">
              <span>Realizable Liquidity-Adjusted Runway</span>
              <TermTooltip term="Realizable" label="Realizable" />
            </span>
            <span className="font-mono text-xs text-[var(--vg-ink-secondary)]">
              R<sub>i</sub> = L<sub>i</sub> ÷ 2
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--vg-ink)] sm:text-3xl">
            {policyEval ? formatMonths(policyEval.realizableRunwayMonths) : '—'}
          </div>
          <div className="mt-3 flex flex-col gap-1.5 border-t border-[var(--vg-mint-border)] pt-2.5 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--vg-ink-secondary)]">Realizable Total Value</span>
              <span className="font-mono font-bold text-[var(--vg-ink)]">
                {valuation ? formatUsd(valuation.realizableTotalUsd) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--vg-ink-secondary)]">Realizable Share</span>
              <span className="font-mono font-semibold text-[var(--vg-ink)]">
                {realizablePct !== null ? formatPct(realizablePct) : '—'} of paper
              </span>
            </div>
            {realizableReceiptIds.length > 0 ? (
              <div className="pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vg-ink-muted)]">
                  Input Receipts
                </div>
                <ReceiptChipsRow
                  receiptIds={realizableReceiptIds}
                  onSelectReceiptId={onSelectReceiptId}
                />
              </div>
            ) : null}
          </div>
        </div>

        {/* Card 3: Hidden Liquidity Haircut ($) */}
        <div className="vg-status-warn border-2 p-4">
          <div className="flex items-center justify-between text-xs font-bold sm:text-sm">
            <span className="inline-flex items-center">
              <span>Hidden Liquidity Haircut ($)</span>
              <TermTooltip term="Haircut" label="Haircut" />
            </span>
            <TrendingDown className="h-4 w-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight sm:text-3xl">
            {valuation ? formatUsd(valuation.liquidityHaircutUsd) : '—'}
          </div>
          <div className="mt-3 flex flex-col gap-1.5 border-t border-[var(--vg-warn-border)]/40 pt-2.5 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="opacity-90">Paper Value Haircut</span>
              <span className="font-mono font-bold">
                {valuation ? formatPct(valuation.liquidityHaircutPct) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="opacity-90">Stablecoin Deficit</span>
              <span className="font-mono font-bold text-[var(--vg-ink)]">
                {policyEval ? formatUsd(policyEval.stableRunwayDeficitUsd) : '—'}
              </span>
            </div>
            {haircutReceiptIds.length > 0 ? (
              <div className="pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider opacity-80">
                  Input Receipts
                </div>
                <ReceiptChipsRow
                  receiptIds={haircutReceiptIds}
                  onSelectReceiptId={onSelectReceiptId}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Vault 0 Holdings Breakdown Table (Collapsed by Default) */}
      {valuation && valuation.assets.length > 0 ? (
        <details
          data-collapsible-table="holdings"
          className="group mt-5 border-2 border-[var(--vg-border)] bg-[var(--vg-card)]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-[var(--vg-mint-soft)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[var(--vg-ink)] hover:bg-[var(--vg-subpanel)]">
            <span>
              Asset Breakdown Table ({valuation.assets.length} holdings) · Paper{' '}
              {formatUsd(valuation.paperTotalUsd, 0)} vs. Realizable{' '}
              {formatUsd(valuation.realizableTotalUsd, 0)}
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
                <th className="px-3.5 py-2.5">Asset</th>
                <th className="px-3.5 py-2.5 text-right">Balance</th>
                <th className="px-3.5 py-2.5 text-right">Spot Price</th>
                <th className="px-3.5 py-2.5 text-right">Paper Value</th>
                <th className="px-3.5 py-2.5 text-right">Weight</th>
                <th className="px-3.5 py-2.5 text-right">
                  Pool Depth (L<sub>i</sub>)
                </th>
                <th className="px-3.5 py-2.5 text-right">Realizable</th>
                <th className="px-3.5 py-2.5 text-right">Haircut ($)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--vg-border-soft)]">
              {valuation.assets.map((asset) => {
                const poolLabel = poolNamesByMint[asset.mint];
                return (
                  <tr key={asset.mint} className="hover:bg-[var(--vg-subpanel)]">
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--vg-ink)]">{asset.symbol}</span>
                        <span
                          className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                            asset.isStablecoin
                              ? 'vg-mint-surface text-[var(--vg-ink)]'
                              : 'border-[var(--vg-border-soft)] bg-[var(--vg-bg)] text-[var(--vg-ink-secondary)]'
                          }`}
                        >
                          {asset.isStablecoin ? 'STABLE' : 'VOLATILE'}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-[var(--vg-ink-muted)]">
                        {shortenAddress(asset.mint, 5)}
                        {asset.dexId ? ` · ${asset.dexId}` : ''}
                        {poolLabel ? ` (${poolLabel})` : ''}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-medium text-[var(--vg-ink)]">
                      {formatTokenAmount(asset.balance)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-[var(--vg-ink)]">
                      <div>{formatPriceUsd(asset.priceUsd)}</div>
                      {asset.poolPriceUsd !== undefined ? (
                        <div className="text-[10px] text-[var(--vg-ink-muted)]">
                          pool {formatPriceUsd(asset.poolPriceUsd)}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-[var(--vg-ink)]">
                      {formatUsd(asset.paperValueUsd)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono text-[var(--vg-ink-secondary)]">
                      <div>{formatPct(asset.portfolioWeight * 100)}</div>
                      {asset.weightReceiptIds && asset.weightReceiptIds.length > 0 ? (
                        <div className="mt-1 flex flex-wrap justify-end gap-1">
                          {asset.weightReceiptIds.map((id) => (
                            <button
                              key={`w-${asset.mint}-${id}`}
                              type="button"
                              onClick={() => onSelectReceiptId?.(id)}
                              className="vg-btn-cream px-1 py-0.5 font-mono text-[9px] font-semibold"
                              title={`Weight input receipt ${id}`}
                            >
                              {id}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono text-[var(--vg-ink-secondary)]">
                      {asset.isStablecoin ? (
                        <span className="text-[var(--vg-ink-muted)]">0 haircut</span>
                      ) : (
                        <div>
                          <div className="font-semibold text-[var(--vg-ink)]">
                            {formatUsd(asset.poolLiquidityUsd, 0)}
                          </div>
                          <div className="text-[10px] text-[var(--vg-ink-muted)]">
                            eff.vol {formatUsd(asset.effectiveDailyVolumeUsd, 0)}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono font-bold text-[var(--vg-ink)]">
                      {formatUsd(asset.realizableValueUsd)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right align-top font-mono font-bold text-[var(--vg-warn-text)]">
                      <div>{asset.isStablecoin ? '$0.00' : formatUsd(asset.liquidityHaircutUsd)}</div>
                      {asset.haircutReceiptIds && asset.haircutReceiptIds.length > 0 ? (
                        <div className="mt-1 flex flex-wrap justify-end gap-1">
                          {asset.haircutReceiptIds.map((id) => (
                            <button
                              key={`h-${asset.mint}-${id}`}
                              type="button"
                              onClick={() => onSelectReceiptId?.(id)}
                              className="vg-btn-cream px-1 py-0.5 font-mono text-[9px] font-semibold text-[var(--vg-ink)]"
                              title={`Haircut input receipt ${id}`}
                            >
                              {id}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </details>
      ) : null}
    </section>
  );
}
