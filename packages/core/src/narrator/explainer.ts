import { buildReceiptBundleHash } from '../receipts';
import type {
  DataReceipt,
  OperatingMode,
  PolicyEvaluation,
  PortfolioValuation,
  TranchePlanSummary,
  TreasuryBrief,
} from '../types';

export interface GenerateTreasuryBriefInput {
  mode: OperatingMode;
  valuation: PortfolioValuation;
  policyEvaluation: PolicyEvaluation;
  trancheSummary: TranchePlanSummary;
  receipts: readonly DataReceipt[];
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatMonths(value: number | null): string {
  if (value === null) {
    return 'N/A';
  }
  return `${value.toFixed(2)} months`;
}

/**
 * Generates a deterministic plain-English operational brief strictly from
 * computed valuation/policy/tranche outputs and verified DataReceipt IDs.
 */
export function generateTreasuryBrief(input: GenerateTreasuryBriefInput): TreasuryBrief {
  const { mode, valuation, policyEvaluation, trancheSummary, receipts } = input;
  const citedReceiptIds = receipts.map((receipt) => receipt.id);
  const receiptBundleSha256 = buildReceiptBundleHash(receipts);

  const statusTag =
    policyEvaluation.overallStatus === 'COMPLIANT'
      ? 'COMPLIANT'
      : policyEvaluation.overallStatus === 'BLOCKED'
        ? 'EXIT BLOCKED'
        : 'POLICY BREACH';

  const headline = `[${mode.toUpperCase()}] ${statusTag}: Paper ${formatUsd(valuation.paperTotalUsd)} vs. Realizable ${formatUsd(valuation.realizableTotalUsd)} (Haircut ${formatUsd(valuation.liquidityHaircutUsd)})`;

  const breachedRules = policyEvaluation.rules.filter(
    (rule) => rule.status !== 'PASS' && rule.status !== 'EXEMPT',
  );
  const bulletPoints: string[] = [
    `Valuation: Paper total ${formatUsd(valuation.paperTotalUsd)} (${formatMonths(policyEvaluation.paperRunwayMonths)}), Liquidity-adjusted realizable ${formatUsd(valuation.realizableTotalUsd)} (${formatMonths(policyEvaluation.realizableRunwayMonths)}), Hidden liquidity haircut ${formatUsd(valuation.liquidityHaircutUsd)} (${valuation.liquidityHaircutPct.toFixed(2)}%).`,
    `Stablecoin Runway: ${formatUsd(valuation.stablePaperUsd)} stablecoins covering ${formatMonths(policyEvaluation.stableRunwayMonths)} at ${formatUsd(policyEvaluation.monthlyBurnUsd)}/mo burn${policyEvaluation.stableRunwayDeficitUsd > 0 ? ` (deficit ${formatUsd(policyEvaluation.stableRunwayDeficitUsd)})` : ''}.`,
  ];

  if (breachedRules.length === 0) {
    bulletPoints.push('Policy Checks: All runway, concentration, and pool liquidity rules PASS.');
  } else {
    for (const rule of breachedRules) {
      bulletPoints.push(`Rule [${rule.status}] ${rule.label}: ${rule.detail}`);
    }
  }

  if (trancheSummary.plans.length > 0) {
    for (const plan of trancheSummary.plans) {
      if (plan.blocked) {
        bulletPoints.push(
          `Tranche Plan (${plan.symbol}): BLOCKED (${plan.blockReason ?? 'UNKNOWN'}) for ${formatUsd(plan.targetTrimUsd)} target trim.`,
        );
      } else {
        const firstTranche = plan.tranches[0];
        bulletPoints.push(
          `Tranche Plan (${plan.symbol}): Split ${formatUsd(plan.targetTrimUsd)} into ${plan.trancheCount} tranche(s) (Tranche 1: ${formatUsd(firstTranche?.usdAmount ?? 0)}, max impact ${plan.maxTrancheImpactPct.toFixed(2)}% vs. naive ${plan.naiveImpactPct.toFixed(2)}%); saves ${formatUsd(plan.slippageSavedUsd)}.`,
        );
      }
    }
  }

  const receiptCitation =
    citedReceiptIds.length > 0
      ? `Receipts cited (${citedReceiptIds.length}): ${citedReceiptIds.join(', ')} [bundle:${receiptBundleSha256.slice(0, 16)}].`
      : `Receipts cited: none [bundle:${receiptBundleSha256.slice(0, 16)}].`;
  bulletPoints.push(receiptCitation);

  const summaryParts: string[] = [
    `Treasury paper value is ${formatUsd(valuation.paperTotalUsd)}, but AMM pool depth leaves ${formatUsd(valuation.realizableTotalUsd)} realizable (a ${formatUsd(valuation.liquidityHaircutUsd)} liquidity haircut).`,
    `Stablecoin runway stands at ${formatMonths(policyEvaluation.stableRunwayMonths)}.`,
  ];

  if (breachedRules.length > 0) {
    summaryParts.push(
      `Detected ${breachedRules.length} policy issue(s): ${breachedRules.map((r) => `${r.label} [${r.status}]`).join('; ')}.`,
    );
  } else {
    summaryParts.push('All treasury policy thresholds pass.');
  }

  if (trancheSummary.totalTargetTrimUsd > 0) {
    summaryParts.push(
      `Liquidity-safe tranching across ${formatUsd(trancheSummary.totalTargetTrimUsd)} reduces expected slippage from ${formatUsd(trancheSummary.totalNaiveSlippageUsd)} to ${formatUsd(trancheSummary.totalTranchedSlippageUsd)}, saving ${formatUsd(trancheSummary.totalSlippageSavedUsd)}.`,
    );
  }

  summaryParts.push(receiptCitation);

  return {
    headline,
    summary: summaryParts.join(' '),
    bulletPoints,
    citedReceiptIds,
    receiptBundleSha256,
  };
}
