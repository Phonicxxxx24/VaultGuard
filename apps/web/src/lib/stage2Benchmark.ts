import {
  buildTranchePlanSummary,
  evaluatePolicy,
  valuatePortfolio,
  type TreasuryAssetInput,
} from '@vaultguard/core';

export interface Stage2BenchmarkMetrics {
  targetTrimUsd: number;
  trancheCount: number;
  naiveSlippageUsd: number;
  tranchedSlippageUsd: number;
  slippageSavedUsd: number;
}

/**
 * Computes the Stage 2 landing-page benchmark directly from @vaultguard/core's
 * deterministic math engine using the Section 3.2 synthetic treasury vector.
 */
export function computeStage2Benchmark(): Stage2BenchmarkMetrics {
  const monthlyBurnUsd = 50_000;
  const policy = {
    minStableRunwayMonths: 6.0,
    maxSingleVolatileWeight: 0.35,
    maxImpactPerTranche: 0.015,
    maxDailyVolumeShare: 0.05,
    minPoolLiquidityUsd: 50_000,
  };

  const syntheticAssets: TreasuryAssetInput[] = [
    {
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      balance: 200_000,
      priceUsd: 1.0,
      isStablecoin: true,
      poolLiquidityUsd: 0,
      poolVolume24hUsd: 0,
    },
    {
      mint: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL',
      name: 'Solana',
      decimals: 9,
      balance: 2_500,
      priceUsd: 160.0,
      isStablecoin: false,
      poolLiquidityUsd: 45_000_000,
      poolVolume24hUsd: 120_000_000,
    },
    {
      mint: 'TokenX1111111111111111111111111111111111111',
      symbol: 'TOKEN-X',
      name: 'Long-Tail Token X',
      decimals: 6,
      balance: 2_000_000,
      priceUsd: 0.2,
      isStablecoin: false,
      poolLiquidityUsd: 1_200_000,
      poolVolume24hUsd: 280_000,
      gtScore: 75,
      mintAuthorityActive: false,
      top10HolderPercent: 25,
    },
  ];

  const valuation = valuatePortfolio(syntheticAssets, policy);
  const policyEval = evaluatePolicy(valuation, monthlyBurnUsd, policy);
  const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations, policy);
  const tokenXPlan = trancheSummary.plans.find((p) => p.symbol === 'TOKEN-X');

  return {
    targetTrimUsd: tokenXPlan?.targetTrimUsd ?? 0,
    trancheCount: tokenXPlan?.trancheCount ?? 0,
    naiveSlippageUsd: tokenXPlan?.naiveSlippageUsd ?? 0,
    tranchedSlippageUsd: tokenXPlan?.tranchedSlippageUsd ?? 0,
    slippageSavedUsd: tokenXPlan?.slippageSavedUsd ?? 0,
  };
}
