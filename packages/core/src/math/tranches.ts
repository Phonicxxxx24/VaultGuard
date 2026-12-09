import {
  DEFAULT_POLICY_CONFIG,
  type AssetTranchePlan,
  type ExecutionTranche,
  type PolicyConfig,
  type TargetTrimAllocation,
  type TranchePlanSummary,
} from '../types';
import { computeAmmImpact } from './liquidity';

const FLOAT_EPSILON = 1e-9;

/**
 * Computes maximum safe single-tranche USD trade size:
 * min((s_max / (1 - s_max)) * R_i, gamma_max * Vol_24h,i)
 */
export function computeMaxSafeTrancheUsd(
  quoteReserveUsd: number,
  poolVolume24hUsd: number,
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): number {
  if (
    !Number.isFinite(quoteReserveUsd) ||
    !Number.isFinite(poolVolume24hUsd) ||
    quoteReserveUsd <= 0 ||
    poolVolume24hUsd <= 0
  ) {
    return 0;
  }
  if (
    !Number.isFinite(policy.maxImpactPerTranche) ||
    policy.maxImpactPerTranche <= 0 ||
    policy.maxImpactPerTranche >= 1 ||
    !Number.isFinite(policy.maxDailyVolumeShare) ||
    policy.maxDailyVolumeShare <= 0
  ) {
    return 0;
  }

  const impactCapUsd =
    (policy.maxImpactPerTranche / (1 - policy.maxImpactPerTranche)) * quoteReserveUsd;
  const volumeCapUsd = policy.maxDailyVolumeShare * poolVolume24hUsd;
  return Math.max(0, Math.min(impactCapUsd, volumeCapUsd));
}

/**
 * Rounds safe capacity down to $1,000 increments when >= $2,000; otherwise returns exact safe cap.
 */
export function computeChunkSizeUsd(maxSafeTrancheUsd: number): number {
  if (!Number.isFinite(maxSafeTrancheUsd) || maxSafeTrancheUsd <= 0) {
    return 0;
  }
  if (maxSafeTrancheUsd >= 2000) {
    return Math.floor(maxSafeTrancheUsd / 1000) * 1000;
  }
  return maxSafeTrancheUsd;
}

/**
 * Splits an asset's target trim into slippage-capped execution tranches and computes
 * naive vs. tranched slippage savings.
 */
export function sizeAssetTranches(
  allocation: TargetTrimAllocation,
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): AssetTranchePlan {
  const targetTrimUsd =
    Number.isFinite(allocation.targetTrimUsd) && allocation.targetTrimUsd > 0
      ? allocation.targetTrimUsd
      : 0;
  const safePrice =
    Number.isFinite(allocation.priceUsd) && allocation.priceUsd > 0 ? allocation.priceUsd : 0;
  const targetTrimTokens = safePrice > 0 ? targetTrimUsd / safePrice : 0;

  const hasMedian7d =
    allocation.medianDailyVolume7dUsd !== undefined &&
    Number.isFinite(allocation.medianDailyVolume7dUsd) &&
    allocation.medianDailyVolume7dUsd >= 0;
  const effectiveDailyVolumeUsd =
    allocation.effectiveDailyVolumeUsd !== undefined &&
    Number.isFinite(allocation.effectiveDailyVolumeUsd) &&
    allocation.effectiveDailyVolumeUsd >= 0
      ? allocation.effectiveDailyVolumeUsd
      : hasMedian7d
        ? Math.min(allocation.poolVolume24hUsd, allocation.medianDailyVolume7dUsd!)
        : allocation.poolVolume24hUsd;
  const volumeBasis: 'min(vol24h, median7d)' | 'vol24h_fallback' =
    allocation.volumeBasis ?? (hasMedian7d ? 'min(vol24h, median7d)' : 'vol24h_fallback');

  const naiveImpact = computeAmmImpact(targetTrimUsd, allocation.quoteReserveUsd, false);
  const naiveImpactPct = naiveImpact * 100;
  const naiveBlockedByImpact = targetTrimUsd > 0 && naiveImpact > policy.maxImpactPerTranche;
  const naiveSlippageUsd = targetTrimUsd * naiveImpact;
  const maxSafeTrancheUsd = computeMaxSafeTrancheUsd(
    allocation.quoteReserveUsd,
    effectiveDailyVolumeUsd,
    policy,
  );
  const chunkSizeUsd = computeChunkSizeUsd(maxSafeTrancheUsd);

  const policyBlockedReason = allocation.isIlliquidExitBlocked
    ? 'ILLIQUID_EXIT_BLOCKED'
    : allocation.isExitRiskBlocked
      ? 'EXIT_RISK_BLOCKED'
      : allocation.isExitRiskUnverified
        ? 'EXIT_RISK_UNVERIFIED'
        : allocation.isPriceDivergenceBlocked
          ? 'PRICE_DIVERGENCE_BLOCKED'
          : undefined;
  const citedReceiptIds = allocation.citedReceiptIds ?? [];

  if (targetTrimUsd <= FLOAT_EPSILON) {
    return {
      mint: allocation.mint,
      symbol: allocation.symbol,
      priceUsd: allocation.priceUsd,
      targetTrimUsd: 0,
      targetTrimTokens: 0,
      quoteReserveUsd: allocation.quoteReserveUsd,
      poolLiquidityUsd: allocation.poolLiquidityUsd,
      poolVolume24hUsd: allocation.poolVolume24hUsd,
      medianDailyVolume7dUsd: allocation.medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd,
      volumeBasis,
      naiveImpact: 0,
      naiveImpactPct: 0,
      naiveBlockedByImpact: false,
      naiveSlippageUsd: 0,
      maxSafeTrancheUsd,
      chunkSizeUsd,
      trancheCount: 0,
      tranches: [],
      maxTrancheImpact: 0,
      maxTrancheImpactPct: 0,
      tranchedSlippageUsd: 0,
      slippageSavedUsd: 0,
      blocked: policyBlockedReason !== undefined,
      blockReason: policyBlockedReason,
      citedReceiptIds,
    };
  }

  if (policyBlockedReason !== undefined || allocation.quoteReserveUsd <= 0) {
    return {
      mint: allocation.mint,
      symbol: allocation.symbol,
      priceUsd: allocation.priceUsd,
      targetTrimUsd,
      targetTrimTokens,
      quoteReserveUsd: allocation.quoteReserveUsd,
      poolLiquidityUsd: allocation.poolLiquidityUsd,
      poolVolume24hUsd: allocation.poolVolume24hUsd,
      medianDailyVolume7dUsd: allocation.medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd,
      volumeBasis,
      naiveImpact,
      naiveImpactPct,
      naiveBlockedByImpact,
      naiveSlippageUsd,
      maxSafeTrancheUsd: 0,
      chunkSizeUsd: 0,
      trancheCount: 0,
      tranches: [],
      maxTrancheImpact: 0,
      maxTrancheImpactPct: 0,
      tranchedSlippageUsd: 0,
      slippageSavedUsd: 0,
      blocked: true,
      blockReason: policyBlockedReason ?? 'ILLIQUID_EXIT_BLOCKED',
      citedReceiptIds,
    };
  }

  if (safePrice <= 0) {
    return {
      mint: allocation.mint,
      symbol: allocation.symbol,
      priceUsd: allocation.priceUsd,
      targetTrimUsd,
      targetTrimTokens: 0,
      quoteReserveUsd: allocation.quoteReserveUsd,
      poolLiquidityUsd: allocation.poolLiquidityUsd,
      poolVolume24hUsd: allocation.poolVolume24hUsd,
      medianDailyVolume7dUsd: allocation.medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd,
      volumeBasis,
      naiveImpact,
      naiveImpactPct,
      naiveBlockedByImpact,
      naiveSlippageUsd,
      maxSafeTrancheUsd,
      chunkSizeUsd,
      trancheCount: 0,
      tranches: [],
      maxTrancheImpact: 0,
      maxTrancheImpactPct: 0,
      tranchedSlippageUsd: 0,
      slippageSavedUsd: 0,
      blocked: true,
      blockReason: 'ZERO_OR_NEGATIVE_PRICE',
      citedReceiptIds,
    };
  }

  if (maxSafeTrancheUsd <= FLOAT_EPSILON || chunkSizeUsd <= FLOAT_EPSILON) {
    return {
      mint: allocation.mint,
      symbol: allocation.symbol,
      priceUsd: allocation.priceUsd,
      targetTrimUsd,
      targetTrimTokens,
      quoteReserveUsd: allocation.quoteReserveUsd,
      poolLiquidityUsd: allocation.poolLiquidityUsd,
      poolVolume24hUsd: allocation.poolVolume24hUsd,
      medianDailyVolume7dUsd: allocation.medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd,
      volumeBasis,
      naiveImpact,
      naiveImpactPct,
      naiveBlockedByImpact,
      naiveSlippageUsd,
      maxSafeTrancheUsd,
      chunkSizeUsd,
      trancheCount: 0,
      tranches: [],
      maxTrancheImpact: 0,
      maxTrancheImpactPct: 0,
      tranchedSlippageUsd: 0,
      slippageSavedUsd: 0,
      blocked: true,
      blockReason: 'ZERO_SAFE_CAPACITY',
      citedReceiptIds,
    };
  }

  const trancheAmounts: number[] = [];
  if (targetTrimUsd <= maxSafeTrancheUsd + FLOAT_EPSILON) {
    trancheAmounts.push(targetTrimUsd);
  } else {
    let remaining = targetTrimUsd;
    while (remaining > FLOAT_EPSILON) {
      const nextChunk = remaining > chunkSizeUsd + FLOAT_EPSILON ? chunkSizeUsd : remaining;
      trancheAmounts.push(nextChunk);
      remaining -= nextChunk;
    }
  }

  const totalTranches = trancheAmounts.length;
  let tranchedSlippageUsd = 0;
  let maxTrancheImpact = 0;

  const tranches: ExecutionTranche[] = trancheAmounts.map((usdAmount, index) => {
    const estimatedImpact = computeAmmImpact(usdAmount, allocation.quoteReserveUsd, false);
    const estimatedSlippageUsd = usdAmount * estimatedImpact;
    tranchedSlippageUsd += estimatedSlippageUsd;
    if (estimatedImpact > maxTrancheImpact) {
      maxTrancheImpact = estimatedImpact;
    }

    return {
      trancheNumber: index + 1,
      totalTranches,
      usdAmount,
      tokenAmount: usdAmount / safePrice,
      estimatedImpact,
      estimatedImpactPct: estimatedImpact * 100,
      estimatedSlippageUsd,
      volumeShare: effectiveDailyVolumeUsd > 0 ? usdAmount / effectiveDailyVolumeUsd : 0,
    };
  });

  const slippageSavedUsd = Math.max(0, naiveSlippageUsd - tranchedSlippageUsd);

  return {
    mint: allocation.mint,
    symbol: allocation.symbol,
    priceUsd: allocation.priceUsd,
    targetTrimUsd,
    targetTrimTokens,
    quoteReserveUsd: allocation.quoteReserveUsd,
    poolLiquidityUsd: allocation.poolLiquidityUsd,
    poolVolume24hUsd: allocation.poolVolume24hUsd,
    medianDailyVolume7dUsd: allocation.medianDailyVolume7dUsd,
    effectiveDailyVolumeUsd,
    volumeBasis,
    naiveImpact,
    naiveImpactPct,
    naiveBlockedByImpact,
    naiveSlippageUsd,
    maxSafeTrancheUsd,
    chunkSizeUsd,
    trancheCount: totalTranches,
    tranches,
    maxTrancheImpact,
    maxTrancheImpactPct: maxTrancheImpact * 100,
    tranchedSlippageUsd,
    slippageSavedUsd,
    blocked: false,
    citedReceiptIds,
  };
}

export interface SimulateTranchesInput {
  mint: string;
  symbol: string;
  priceUsd: number;
  sellUsd: number;
  poolLiquidityUsd: number;
  poolVolume24hUsd: number;
  medianDailyVolume7dUsd?: number;
}

/**
 * Convenience entry point for direct tranche simulation (used by MCP simulate_liquidity_tranches).
 */
export function simulateTranchesForAmount(
  input: SimulateTranchesInput,
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): AssetTranchePlan {
  const safeLiquidity =
    Number.isFinite(input.poolLiquidityUsd) && input.poolLiquidityUsd > 0
      ? input.poolLiquidityUsd
      : 0;
  const safeVolume =
    Number.isFinite(input.poolVolume24hUsd) && input.poolVolume24hUsd > 0
      ? input.poolVolume24hUsd
      : 0;
  const hasMedian =
    input.medianDailyVolume7dUsd !== undefined &&
    Number.isFinite(input.medianDailyVolume7dUsd) &&
    input.medianDailyVolume7dUsd >= 0;
  const safeMedian = hasMedian ? input.medianDailyVolume7dUsd : undefined;
  const effectiveVol = safeMedian !== undefined ? Math.min(safeVolume, safeMedian) : safeVolume;
  const safePrice = Number.isFinite(input.priceUsd) && input.priceUsd > 0 ? input.priceUsd : 0;
  const safeSell = Number.isFinite(input.sellUsd) && input.sellUsd > 0 ? input.sellUsd : 0;

  const allocation: TargetTrimAllocation = {
    mint: input.mint,
    symbol: input.symbol,
    balance: safePrice > 0 ? safeSell / safePrice : 0,
    priceUsd: safePrice,
    paperValueUsd: safeSell,
    portfolioWeight: 0,
    concentrationExcessUsd: 0,
    additionalRunwayTrimUsd: 0,
    targetTrimUsd: safeSell,
    poolLiquidityUsd: safeLiquidity,
    quoteReserveUsd: safeLiquidity / 2,
    poolVolume24hUsd: safeVolume,
    medianDailyVolume7dUsd: safeMedian,
    effectiveDailyVolumeUsd: effectiveVol,
    volumeBasis: safeMedian !== undefined ? 'min(vol24h, median7d)' : 'vol24h_fallback',
    isIlliquidExitBlocked: safeLiquidity < policy.minPoolLiquidityUsd,
  };

  return sizeAssetTranches(allocation, policy);
}

/**
 * Aggregates tranche plans across all assets with positive target trims (or blocked exits).
 */
export function buildTranchePlanSummary(
  allocations: readonly TargetTrimAllocation[],
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): TranchePlanSummary {
  const activeAllocations = allocations.filter(
    (alloc) =>
      alloc.targetTrimUsd > FLOAT_EPSILON ||
      alloc.isIlliquidExitBlocked ||
      Boolean(alloc.isExitRiskBlocked) ||
      Boolean(alloc.isExitRiskUnverified) ||
      Boolean(alloc.isPriceDivergenceBlocked),
  );

  const plans = activeAllocations.map((alloc) => sizeAssetTranches(alloc, policy));

  let totalTargetTrimUsd = 0;
  let totalNaiveSlippageUsd = 0;
  let totalTranchedSlippageUsd = 0;
  let totalSlippageSavedUsd = 0;
  let hasBlockedPlan = false;

  for (const plan of plans) {
    totalTargetTrimUsd += plan.targetTrimUsd;
    totalNaiveSlippageUsd += plan.naiveSlippageUsd;
    totalTranchedSlippageUsd += plan.tranchedSlippageUsd;
    totalSlippageSavedUsd += plan.slippageSavedUsd;
    if (plan.blocked) {
      hasBlockedPlan = true;
    }
  }

  return {
    plans,
    totalTargetTrimUsd,
    totalNaiveSlippageUsd,
    totalTranchedSlippageUsd,
    totalSlippageSavedUsd,
    hasBlockedPlan,
  };
}
