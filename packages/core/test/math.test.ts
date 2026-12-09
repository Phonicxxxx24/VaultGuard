import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY_CONFIG,
  buildDataReceipt,
  buildTranchePlanSummary,
  computeAmmImpact,
  computeMaxSafeTrancheUsd,
  computeRealizableValueUsd,
  computeRunwayMonths,
  evaluatePolicy,
  generateTreasuryBrief,
  simulateTranchesForAmount,
  valuatePortfolio,
  type TreasuryAssetInput,
} from '../src/index';

function expectWithinUsd(actual: number, expected: number, toleranceUsd = 1.0): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(toleranceUsd);
}

function expectWithinPctPoints(actualPct: number, expectedPct: number, tolerancePct = 0.01): void {
  expect(Math.abs(actualPct - expectedPct)).toBeLessThanOrEqual(tolerancePct);
}

describe('VaultGuard deterministic math engine — Section 3.2 synthetic test vector', () => {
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

  it('matches Section 3.2 portfolio valuation, runway breach, and liquidity haircut', () => {
    const valuation = valuatePortfolio(syntheticAssets, policy);
    const policyEval = evaluatePolicy(valuation, monthlyBurnUsd, policy);

    expectWithinUsd(valuation.paperTotalUsd, 1_000_000.0);
    expectWithinUsd(valuation.realizableTotalUsd, 833_013.1);
    expectWithinUsd(valuation.liquidityHaircutUsd, 166_986.9);

    expect(policyEval.overallStatus).toBe('BREACH');
    expect(policyEval.stableRunwayMonths).not.toBeNull();
    expect(policyEval.stableRunwayMonths!).toBeCloseTo(4.0, 6);
    expectWithinUsd(policyEval.stableRunwayDeficitUsd, 100_000.0);

    const runwayRule = policyEval.rules.find((r) => r.ruleId === 'MIN_STABLE_RUNWAY');
    expect(runwayRule?.status).toBe('BREACH');

    const solWeightRule = policyEval.rules.find(
      (r) => r.ruleId === 'MAX_SINGLE_VOLATILE_WEIGHT' && r.assetSymbol === 'SOL',
    );
    const tokenXWeightRule = policyEval.rules.find(
      (r) => r.ruleId === 'MAX_SINGLE_VOLATILE_WEIGHT' && r.assetSymbol === 'TOKEN-X',
    );
    expect(solWeightRule?.status).toBe('BREACH');
    expect(tokenXWeightRule?.status).toBe('BREACH');
  });

  it('matches Section 3.2 SOL and TOKEN-X tranche sizing and slippage savings', () => {
    const valuation = valuatePortfolio(syntheticAssets, policy);
    const policyEval = evaluatePolicy(valuation, monthlyBurnUsd, policy);
    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations, policy);

    const solPlan = trancheSummary.plans.find((p) => p.symbol === 'SOL');
    const tokenXPlan = trancheSummary.plans.find((p) => p.symbol === 'TOKEN-X');

    expect(solPlan).toBeDefined();
    expect(tokenXPlan).toBeDefined();

    // SOL: $50,000.00 -> 1 tranche (312.5 SOL), impact 0.22%, slippage $110.86
    expectWithinUsd(solPlan!.targetTrimUsd, 50_000.0);
    expect(solPlan!.trancheCount).toBe(1);
    expect(solPlan!.tranches[0]?.tokenAmount).toBeCloseTo(312.5, 6);
    expectWithinPctPoints(solPlan!.maxTrancheImpactPct, 0.22);
    expectWithinUsd(solPlan!.tranchedSlippageUsd, 110.86);
    expect(solPlan!.naiveBlockedByImpact).toBe(false);
    expect(solPlan!.blocked).toBe(false);

    // TOKEN-X: $50,000.00 -> naive impact 7.69% (BLOCKED, naive loss $3,846.15);
    // safe cap min($9,137.06, $14,000.00) = $9,137.06 -> chunk $9,000.00 ->
    // 6 tranches (5 x $9,000 + 1 x $5,000), max tranche impact 1.48%,
    // tranched slippage $705.61 (within ±$1.00), slippage saved $3,140.54 (within ±$1.00)
    expectWithinUsd(tokenXPlan!.targetTrimUsd, 50_000.0);
    expectWithinPctPoints(tokenXPlan!.naiveImpactPct, 7.69);
    expect(tokenXPlan!.naiveBlockedByImpact).toBe(true);
    expectWithinUsd(tokenXPlan!.naiveSlippageUsd, 3_846.15);
    expectWithinUsd(tokenXPlan!.maxSafeTrancheUsd, 9_137.06);
    expectWithinUsd(tokenXPlan!.chunkSizeUsd, 9_000.0);
    expect(tokenXPlan!.trancheCount).toBe(6);

    const expectedTrancheUsd = [9_000, 9_000, 9_000, 9_000, 9_000, 5_000];
    expect(tokenXPlan!.tranches.map((t) => t.usdAmount)).toEqual(expectedTrancheUsd);
    expectWithinPctPoints(tokenXPlan!.maxTrancheImpactPct, 1.48);
    expectWithinUsd(tokenXPlan!.tranchedSlippageUsd, 705.61);
    expectWithinUsd(tokenXPlan!.slippageSavedUsd, 3_140.54);
    expect(tokenXPlan!.blocked).toBe(false);
  });

  it('produces a deterministic plain-English brief strictly citing receipt IDs', () => {
    const valuation = valuatePortfolio(syntheticAssets, policy);
    const policyEval = evaluatePolicy(valuation, monthlyBurnUsd, policy);
    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations, policy);

    const r1 = buildDataReceipt({
      endpoint: 'onchain.networks.tokens.multi.getAddresses',
      params: { network: 'solana', addresses: ['So111...', 'TokenX...'] },
      payload: { sol: 160, tokenX: 0.2 },
      summaryValue: 'SOL=$160.00, TOKEN-X=$0.20',
      fetchedAtUtc: '2026-12-06T00:00:00.000Z',
    });

    const brief = generateTreasuryBrief({
      mode: 'devnet',
      valuation,
      policyEvaluation: policyEval,
      trancheSummary,
      receipts: [r1],
    });

    expect(brief.citedReceiptIds).toEqual([r1.id]);
    expect(brief.summary).toContain(r1.id);
    expect(brief.summary).toContain('$1,000,000.00');
    expect(brief.summary).toContain('$833,013.10');
    expect(brief.headline).toContain('POLICY BREACH');
  });

  it('A10: recomputed 6-tranche TOKEN-X benchmark matches $3,139.81 within $0.01', () => {
    const valuation = valuatePortfolio(syntheticAssets, policy);
    const policyEval = evaluatePolicy(valuation, monthlyBurnUsd, policy);
    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations, policy);
    const tokenXPlan = trancheSummary.plans.find((p) => p.symbol === 'TOKEN-X')!;
    expect(tokenXPlan.trancheCount).toBe(6);
    expect(Math.abs(tokenXPlan.tranchedSlippageUsd - 706.35)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(tokenXPlan.slippageSavedUsd - 3139.81)).toBeLessThanOrEqual(0.01);
  });
});

describe('Mandatory edge-case guards (R_i <= 0, B <= 0, p_i <= 0, V_total <= 0, illiquid block)', () => {
  it('guards R_i <= 0 with 100% impact and ILLIQUID_EXIT_BLOCKED', () => {
    expect(computeAmmImpact(10_000, 0, false)).toBe(1);
    expect(computeAmmImpact(10_000, -500, false)).toBe(1);
    expect(computeRealizableValueUsd(10_000, 0, false)).toBe(0);
    expect(computeMaxSafeTrancheUsd(0, 100_000, DEFAULT_POLICY_CONFIG)).toBe(0);

    const valuation = valuatePortfolio([
      {
        mint: 'IlliquidMint1111111111111111111111111111111',
        symbol: 'MICRO',
        balance: 100_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 20_000, // < 50,000 minimum
        poolVolume24hUsd: 5_000,
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 25,
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 10_000);
    expect(policyEval.overallStatus).toBe('BLOCKED');
    expect(policyEval.hasBlockedExit).toBe(true);
    expect(policyEval.blockedAssets).toEqual(['MICRO']);

    const liqRule = policyEval.rules.find((r) => r.ruleId === 'MIN_POOL_LIQUIDITY');
    expect(liqRule?.status).toBe('BLOCKED');
    expect(liqRule?.detail).toContain('ILLIQUID_EXIT_BLOCKED');

    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    expect(trancheSummary.hasBlockedPlan).toBe(true);
    expect(trancheSummary.plans[0]?.blocked).toBe(true);
    expect(trancheSummary.plans[0]?.blockReason).toBe('ILLIQUID_EXIT_BLOCKED');
    expect(trancheSummary.plans[0]?.tranches).toEqual([]);
  });

  it('guards B <= 0 without NaN or Infinity', () => {
    expect(computeRunwayMonths(500_000, 0)).toBeNull();
    expect(computeRunwayMonths(500_000, -100)).toBeNull();

    const valuation = valuatePortfolio([
      {
        mint: 'USDC',
        symbol: 'USDC',
        balance: 200_000,
        priceUsd: 1,
        isStablecoin: true,
        poolLiquidityUsd: 0,
        poolVolume24hUsd: 0,
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 0);
    expect(policyEval.burnValid).toBe(false);
    expect(policyEval.stableRunwayMonths).toBeNull();
    expect(policyEval.paperRunwayMonths).toBeNull();
    expect(policyEval.realizableRunwayMonths).toBeNull();
    expect(policyEval.overallStatus).toBe('BLOCKED');
  });

  it('guards p_i <= 0 and V_total <= 0 without NaN or Infinity', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'ZeroPriceMint',
        symbol: 'ZPR',
        balance: 1_000,
        priceUsd: 0,
        isStablecoin: false,
        poolLiquidityUsd: 100_000,
        poolVolume24hUsd: 50_000,
      },
      {
        mint: 'NegativePriceMint',
        symbol: 'NPR',
        balance: 1_000,
        priceUsd: -5,
        isStablecoin: false,
        poolLiquidityUsd: 100_000,
        poolVolume24hUsd: 50_000,
      },
    ]);

    expect(valuation.paperTotalUsd).toBe(0);
    expect(valuation.realizableTotalUsd).toBe(0);
    expect(valuation.liquidityHaircutPct).toBe(0);
    for (const asset of valuation.assets) {
      expect(asset.portfolioWeight).toBe(0);
      expect(Number.isNaN(asset.portfolioWeight)).toBe(false);
    }

    const sim = simulateTranchesForAmount({
      mint: 'ZeroPriceMint',
      symbol: 'ZPR',
      priceUsd: 0,
      sellUsd: 10_000,
      poolLiquidityUsd: 200_000,
      poolVolume24hUsd: 100_000,
    });
    expect(sim.blocked).toBe(true);
    expect(sim.blockReason).toBe('ZERO_OR_NEGATIVE_PRICE');
  });

  it('allocates remaining stablecoin runway deficit from deepest R_i downward', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'USDC',
        symbol: 'USDC',
        balance: 100_000,
        priceUsd: 1,
        isStablecoin: true,
        poolLiquidityUsd: 0,
        poolVolume24hUsd: 0,
      },
      {
        mint: 'SOL',
        symbol: 'SOL',
        balance: 1_000,
        priceUsd: 200,
        isStablecoin: false,
        poolLiquidityUsd: 40_000_000, // R = $20M
        poolVolume24hUsd: 100_000_000,
      },
      {
        mint: 'MID',
        symbol: 'MID',
        balance: 100_000,
        priceUsd: 2,
        isStablecoin: false,
        poolLiquidityUsd: 2_000_000, // R = $1M
        poolVolume24hUsd: 500_000,
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 25,
      },
      {
        mint: 'BONK-LIKE',
        symbol: 'MEME',
        balance: 100_000,
        priceUsd: 1,
        isStablecoin: false,
        poolLiquidityUsd: 200_000, // R = $100k
        poolVolume24hUsd: 100_000,
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 25,
      },
    ]);

    // Total = $600k. Burn = $50k/mo -> target stable = $300k, deficit = $200k.
    // Max volatile weight = 0.35 * $600k = $210k -> none of SOL ($200k), MID ($200k), MEME ($100k) breach weight.
    // Remaining deficit $200k must be drawn from deepest R_i (SOL = $200k) first.
    const policyEval = evaluatePolicy(valuation, 50_000);
    const solAlloc = policyEval.trimAllocations.find((a) => a.symbol === 'SOL');
    const midAlloc = policyEval.trimAllocations.find((a) => a.symbol === 'MID');
    const memeAlloc = policyEval.trimAllocations.find((a) => a.symbol === 'MEME');

    expectWithinUsd(policyEval.stableRunwayDeficitUsd, 200_000);
    expectWithinUsd(solAlloc!.targetTrimUsd, 200_000);
    expectWithinUsd(midAlloc!.targetTrimUsd, 0);
    expectWithinUsd(memeAlloc!.targetTrimUsd, 0);
  });
});

describe('Upgrade Pass Guardrails (EXIT_RISK, 7d median volume, PRICE_DIVERGENCE)', () => {
  it('EXIT_RISK blocks auto-drafting when top-10 concentration > 60% or mint authority is active, citing receipt ID', () => {
    const tokenInfoReceiptId = 'rcpt_tokeninfo1234';
    const valuation = valuatePortfolio([
      {
        mint: 'RiskyTop10Mint',
        symbol: 'WHALE',
        balance: 500_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 500_000,
        poolVolume24hUsd: 250_000,
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 72.5, // > 60%
        tokenInfoReceiptId,
      },
      {
        mint: 'RiskyMintAuthMint',
        symbol: 'MINTABLE',
        balance: 500_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 500_000,
        poolVolume24hUsd: 250_000,
        gtScore: 80,
        mintAuthorityActive: true,
        top10HolderPercent: 30,
        tokenInfoReceiptId: 'rcpt_mintauth5678',
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 50_000);
    expect(policyEval.overallStatus).toBe('BLOCKED');
    expect(policyEval.hasBlockedExit).toBe(true);
    expect(policyEval.blockedAssets).toContain('WHALE');
    expect(policyEval.blockedAssets).toContain('MINTABLE');

    const whaleRiskRule = policyEval.rules.find(
      (r) => r.ruleId === 'EXIT_RISK' && r.assetSymbol === 'WHALE',
    );
    expect(whaleRiskRule?.status).toBe('BLOCKED');
    expect(whaleRiskRule?.detail).toContain('EXIT_RISK_BLOCKED');
    expect(whaleRiskRule?.detail).toContain(tokenInfoReceiptId);
    expect(whaleRiskRule?.citedReceiptIds).toEqual([tokenInfoReceiptId]);

    const mintAuthRule = policyEval.rules.find(
      (r) => r.ruleId === 'EXIT_RISK' && r.assetSymbol === 'MINTABLE',
    );
    expect(mintAuthRule?.status).toBe('BLOCKED');
    expect(mintAuthRule?.detail).toContain('mintAuthorityActive=true');

    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    expect(trancheSummary.hasBlockedPlan).toBe(true);
    expect(trancheSummary.plans.every((p) => p.blocked && p.blockReason === 'EXIT_RISK_BLOCKED')).toBe(
      true,
    );
    expect(trancheSummary.plans.every((p) => p.tranches.length === 0)).toBe(true);
  });

  it('effectiveDailyVolume uses min(vol24h, medianDailyVolume7d) when a 1-day volume spike occurs', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'USDC',
        symbol: 'USDC',
        balance: 100_000,
        priceUsd: 1,
        isStablecoin: true,
        poolLiquidityUsd: 0,
        poolVolume24hUsd: 0,
      },
      {
        mint: 'SpikeTokenMint',
        symbol: 'SPIKE',
        balance: 400_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 10_000_000, // R = $5M -> 1.5% impact cap = $76,142
        poolVolume24hUsd: 10_000_000, // 1-day spike -> 5% = $500,000
        medianDailyVolume7dUsd: 200_000, // 7d median = $200k -> 5% = $10,000
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 25,
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 50_000);
    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    const spikePlan = trancheSummary.plans.find((p) => p.symbol === 'SPIKE');

    expect(spikePlan).toBeDefined();
    expect(spikePlan!.volumeBasis).toBe('min(vol24h, median7d)');
    expect(spikePlan!.effectiveDailyVolumeUsd).toBe(200_000);
    // Capped at 5% of $200,000 median volume = $10,000 (not $76k / $500k)
    expectWithinUsd(spikePlan!.maxSafeTrancheUsd, 10_000);
    expect(spikePlan!.chunkSizeUsd).toBe(10_000);
    expect(spikePlan!.trancheCount).toBeGreaterThan(1);
  });

  it('PRICE_DIVERGENCE blocks auto-drafting when spot and pool prices diverge by > 5%, citing both receipt IDs', () => {
    const spotReceiptId = 'rcpt_spot_aaaa1111';
    const poolReceiptId = 'rcpt_pool_bbbb2222';

    const valuation = valuatePortfolio([
      {
        mint: 'USDC',
        symbol: 'USDC',
        balance: 100_000,
        priceUsd: 1,
        isStablecoin: true,
        poolLiquidityUsd: 0,
        poolVolume24hUsd: 0,
      },
      {
        mint: 'DivergentMint',
        symbol: 'DIVERG',
        balance: 300_000,
        priceUsd: 1.0,
        poolPriceUsd: 0.9, // 10% divergence > 5% threshold
        isStablecoin: false,
        poolLiquidityUsd: 1_000_000,
        poolVolume24hUsd: 500_000,
        gtScore: 75,
        mintAuthorityActive: false,
        top10HolderPercent: 25,
        spotPriceReceiptId: spotReceiptId,
        poolReceiptId,
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 50_000);
    expect(policyEval.overallStatus).toBe('BLOCKED');
    expect(policyEval.hasBlockedExit).toBe(true);
    expect(policyEval.blockedAssets).toContain('DIVERG');

    const divRule = policyEval.rules.find(
      (r) => r.ruleId === 'PRICE_DIVERGENCE' && r.assetSymbol === 'DIVERG',
    );
    expect(divRule?.status).toBe('BLOCKED');
    expect(divRule?.actualValue).toBeCloseTo(0.1, 6);
    expect(divRule?.detail).toContain('PRICE_DIVERGENCE_BLOCKED');
    expect(divRule?.detail).toContain(spotReceiptId);
    expect(divRule?.detail).toContain(poolReceiptId);
    expect(divRule?.citedReceiptIds).toEqual([spotReceiptId, poolReceiptId]);

    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    const plan = trancheSummary.plans.find((p) => p.symbol === 'DIVERG');
    expect(plan?.blocked).toBe(true);
    expect(plan?.blockReason).toBe('PRICE_DIVERGENCE_BLOCKED');
    expect(plan?.tranches).toEqual([]);
  });

  it('A1: EXIT_RISK marks reference assets (SOL, stablecoins) as EXEMPT with visible reason and numbers displayed', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        symbol: 'USDC',
        balance: 150_000,
        priceUsd: 1.0,
        isStablecoin: true,
        gtScore: 79.2,
        mintAuthorityActive: true, // Reference stablecoins naturally have issuer mint authority
        top10HolderPercent: 41.54,
        tokenInfoReceiptId: 'rcpt_usdc_info',
        chainReceiptId: 'chain_001',
      },
      {
        mint: 'So11111111111111111111111111111111111111112',
        symbol: 'SOL',
        balance: 2_500,
        priceUsd: 160.0,
        isStablecoin: false,
        poolLiquidityUsd: 45_000_000,
        poolVolume24hUsd: 120_000_000,
        gtScore: 89.6,
        mintAuthorityActive: false,
        top10HolderPercent: 59.2,
        tokenInfoReceiptId: 'rcpt_sol_info',
        chainReceiptId: 'chain_001',
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 50_000);
    // Stable runway 3.0m < 6.0m => BREACH (NOT BLOCKED by EXIT_RISK)
    expect(policyEval.overallStatus).toBe('BREACH');
    expect(policyEval.hasBlockedExit).toBe(false);

    const usdcRisk = policyEval.rules.find(
      (r) => r.ruleId === 'EXIT_RISK' && r.assetSymbol === 'USDC',
    );
    const solRisk = policyEval.rules.find(
      (r) => r.ruleId === 'EXIT_RISK' && r.assetSymbol === 'SOL',
    );

    expect(usdcRisk?.status).toBe('EXEMPT');
    expect(usdcRisk?.detail).toContain('EXEMPT');
    expect(usdcRisk?.detail).toContain('Reference stablecoin');
    expect(usdcRisk?.detail).toContain('mintAuthority=true');
    expect(usdcRisk?.detail).toContain('top10=41.54%');
    expect(usdcRisk?.detail).toContain('gtScore=79.2');

    expect(solRisk?.status).toBe('EXEMPT');
    expect(solRisk?.detail).toContain('EXEMPT');
    expect(solRisk?.detail).toContain('Reference Layer-1 native asset (SOL)');
    expect(solRisk?.detail).toContain('mintAuthority=false');
    expect(solRisk?.detail).toContain('top10=59.20%');
    expect(solRisk?.detail).toContain('gtScore=89.6');

    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    const solPlan = trancheSummary.plans.find((p) => p.symbol === 'SOL');
    expect(solPlan?.blocked).toBe(false);
    expect(solPlan?.tranches.length).toBeGreaterThan(0);
  });

  it('A2: missing/unknown mintAuthority, top10HolderPercent, or gtScore yields UNVERIFIED and blocks drafting', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        symbol: 'USDC',
        balance: 100_000,
        priceUsd: 1.0,
        isStablecoin: true,
      },
      {
        mint: 'UnknownAuthMint11111111111111111111111111111',
        symbol: 'NOAUTH',
        balance: 300_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 1_000_000,
        poolVolume24hUsd: 500_000,
        gtScore: 78,
        top10HolderPercent: 30,
        // mintAuthorityActive omitted (unknown)
      },
      {
        mint: 'UnknownTop10Mint1111111111111111111111111111',
        symbol: 'NOTOP10',
        balance: 300_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 1_000_000,
        poolVolume24hUsd: 500_000,
        gtScore: 78,
        mintAuthorityActive: false,
        // top10HolderPercent omitted (unknown)
      },
      {
        mint: 'UnknownScoreMint1111111111111111111111111111',
        symbol: 'NOSCORE',
        balance: 300_000,
        priceUsd: 1.0,
        isStablecoin: false,
        poolLiquidityUsd: 1_000_000,
        poolVolume24hUsd: 500_000,
        mintAuthorityActive: false,
        top10HolderPercent: 30,
        // gtScore omitted (unknown)
      },
    ]);

    const policyEval = evaluatePolicy(valuation, 50_000);
    expect(policyEval.overallStatus).toBe('BLOCKED');
    expect(policyEval.hasBlockedExit).toBe(true);
    expect(policyEval.blockedAssets).toEqual(expect.arrayContaining(['NOAUTH', 'NOTOP10', 'NOSCORE']));

    for (const sym of ['NOAUTH', 'NOTOP10', 'NOSCORE']) {
      const rule = policyEval.rules.find(
        (r) => r.ruleId === 'EXIT_RISK' && r.assetSymbol === sym,
      );
      expect(rule?.status).toBe('UNVERIFIED');
      expect(rule?.detail).toContain('EXIT_RISK_UNVERIFIED');
    }

    const trancheSummary = buildTranchePlanSummary(policyEval.trimAllocations);
    expect(trancheSummary.hasBlockedPlan).toBe(true);
    for (const sym of ['NOAUTH', 'NOTOP10', 'NOSCORE']) {
      const plan = trancheSummary.plans.find((p) => p.symbol === sym);
      expect(plan?.blocked).toBe(true);
      expect(plan?.blockReason).toBe('EXIT_RISK_UNVERIFIED');
      expect(plan?.tranches).toEqual([]);
    }
  });

  it('A8 & A9: derived rows list input receipt IDs and PRICE_DIVERGENCE logs both prices, timestamps, and poolAddress', () => {
    const valuation = valuatePortfolio([
      {
        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        symbol: 'USDC',
        balance: 100_000,
        priceUsd: 1.0,
        isStablecoin: true,
        chainReceiptId: 'chain_abc',
        spotPriceReceiptId: 'rcpt_spot',
      },
      {
        mint: 'PoolTokenMint1111111111111111111111111111111',
        symbol: 'WIF',
        balance: 400_000,
        priceUsd: 1.0,
        poolPriceUsd: 0.99,
        poolAddress: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbd4Pm5c5xts',
        isStablecoin: false,
        poolLiquidityUsd: 2_000_000,
        poolVolume24hUsd: 800_000,
        gtScore: 77,
        mintAuthorityActive: false,
        top10HolderPercent: 45,
        chainReceiptId: 'chain_abc',
        spotPriceReceiptId: 'rcpt_spot',
        poolReceiptId: 'rcpt_pool',
        tokenInfoReceiptId: 'rcpt_info',
        ohlcvReceiptId: 'rcpt_ohlcv',
        spotPriceTimestampUtc: '2026-12-09T10:00:00.000Z',
        poolTimestampUtc: '2026-12-09T10:00:05.000Z',
      },
    ]);

    expect(valuation.paperTotalReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);
    expect(valuation.stablePaperReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);
    expect(valuation.realizableTotalReceiptIds).toEqual(['chain_abc', 'rcpt_spot', 'rcpt_pool']);
    expect(valuation.liquidityHaircutReceiptIds).toEqual(['chain_abc', 'rcpt_spot', 'rcpt_pool']);

    const wifVal = valuation.assets.find((a) => a.symbol === 'WIF')!;
    expect(wifVal.weightReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);
    expect(wifVal.haircutReceiptIds).toEqual(['chain_abc', 'rcpt_spot', 'rcpt_pool']);

    const policyEval = evaluatePolicy(valuation, 50_000);
    expect(policyEval.stableRunwayReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);
    expect(policyEval.paperRunwayReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);
    expect(policyEval.realizableRunwayReceiptIds).toEqual(['chain_abc', 'rcpt_spot', 'rcpt_pool']);

    const runwayRule = policyEval.rules.find((r) => r.ruleId === 'MIN_STABLE_RUNWAY');
    expect(runwayRule?.citedReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);

    const weightRule = policyEval.rules.find((r) => r.ruleId === 'MAX_SINGLE_VOLATILE_WEIGHT');
    expect(weightRule?.citedReceiptIds).toEqual(['chain_abc', 'rcpt_spot']);

    const divRule = policyEval.rules.find((r) => r.ruleId === 'PRICE_DIVERGENCE');
    expect(divRule?.status).toBe('PASS');
    expect(divRule?.detail).toContain('$1.000000');
    expect(divRule?.detail).toContain('2026-12-09T10:00:00.000Z');
    expect(divRule?.detail).toContain('$0.990000');
    expect(divRule?.detail).toContain('2026-12-09T10:00:05.000Z');
    expect(divRule?.detail).toContain('EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbd4Pm5c5xts');
  });
});
