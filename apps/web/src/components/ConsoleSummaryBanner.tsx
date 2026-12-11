'use client';

import type { ConsoleProposalSummary, OperatingMode, TreasuryEvaluationResult } from '@/lib/consoleTypes';
import { buildConsolePlainEnglishSummary } from '@/lib/consoleSummary';

interface ConsoleSummaryBannerProps {
  evaluation: TreasuryEvaluationResult | null;
  proposals: readonly ConsoleProposalSummary[];
  mode: OperatingMode;
  isEvaluating?: boolean;
  isStale?: boolean;
}

export function ConsoleSummaryBanner({
  evaluation,
  proposals,
  mode,
  isEvaluating = false,
  isStale = false,
}: ConsoleSummaryBannerProps) {
  const summary = buildConsolePlainEnglishSummary({
    evaluation,
    proposals,
    mode,
    isEvaluating,
  });

  const toneClass =
    summary.tone === 'pass'
      ? 'vg-status-pass border-2'
      : summary.tone === 'warn'
        ? 'vg-status-warn border-2'
        : summary.tone === 'block'
          ? 'vg-status-block border-2'
          : 'vg-glass-panel border-2 border-[var(--vg-border)]';

  return (
    <section
      aria-label="Plain-English Treasury Summary"
      data-testid="console-plain-english-banner"
      className={`${toneClass} flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="border border-current bg-[var(--vg-panel)] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--vg-ink)]">
          Plain-English Summary
        </span>
        <span className="font-mono text-[11px] font-bold uppercase tracking-wide">
          {summary.statusBadge}
          {isStale ? ' (STALE)' : ''}
        </span>
        <p className="text-xs font-medium leading-relaxed text-[var(--vg-ink)] sm:text-[13px]">
          {summary.sentence}
        </p>
      </div>
      {evaluation ? (
        <span className="shrink-0 border border-[var(--vg-border)] bg-[var(--vg-panel)] px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--vg-ink)]">
          Broken rules: {summary.brokenRulesCount}
        </span>
      ) : null}
    </section>
  );
}
