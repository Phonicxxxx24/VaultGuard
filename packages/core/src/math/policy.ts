import {
  DEFAULT_POLICY_CONFIG,
  type AssetValuation,
  type OverallPolicyStatus,
  type PolicyConfig,
  type PolicyEvaluation,
  type PolicyRuleResult,
  type PortfolioValuation,
  type TargetTrimAllocation,
} from '../types';

const WSOL_REFERENCE_MINT = 'So11111111111111111111111111111111111111112';

function dedupeIds(ids: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function getReferenceAssetExemptReason(asset: AssetValuation): string | null {
  if (asset.isStablecoin) {
    return 'Reference stablecoin (issuer mint/burn mechanics expected)';
  }
  if (asset.mint === WSOL_REFERENCE_MINT || asset.symbol.trim().toUpperCase() === 'SOL') {
    return 'Reference Layer-1 native asset (SOL)';
  }
  return null;
}

function formatSecurityNumbersSummary(asset: AssetValuation): string {
  const mintAuthText =
    asset.mintAuthorityActive === undefined ? 'unknown' : String(asset.mintAuthorityActive);
  const top10Text =
    asset.top10HolderPercent !== undefined ? `${asset.top10HolderPercent.toFixed(2)}%` : 'unknown';
  const gtScoreText = asset.gtScore !== undefined ? asset.gtScore.toFixed(1) : 'unknown';
  return `mintAuthority=${mintAuthText}, top10=${top10Text}, gtScore=${gtScoreText}`;
}

/**
 * Computes runway in months with explicit guard for monthlyBurnUsd <= 0.
 */
export function computeRunwayMonths(valueUsd: number, monthlyBurnUsd: number): number | null {
  if (!Number.isFinite(monthlyBurnUsd) || monthlyBurnUsd <= 0) {
    return null;
  }
  if (!Number.isFinite(valueUsd) || valueUsd <= 0) {
    return 0;
  }
  return valueUsd / monthlyBurnUsd;
}

/**
 * Evaluates VaultGuard treasury policy rules and allocates target USD trims
 * across volatile holdings (concentration excess first, then deepest R_i downward).
 */
export function evaluatePolicy(
  valuation: PortfolioValuation,
  monthlyBurnUsd: number,
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): PolicyEvaluation {
  const rules: PolicyRuleResult[] = [];
  const burnValid = Number.isFinite(monthlyBurnUsd) && monthlyBurnUsd > 0;

  const stableRunwayMonths = computeRunwayMonths(valuation.stablePaperUsd, monthlyBurnUsd);
  const paperRunwayMonths = computeRunwayMonths(valuation.paperTotalUsd, monthlyBurnUsd);
  const realizableRunwayMonths = computeRunwayMonths(valuation.realizableTotalUsd, monthlyBurnUsd);

  const stableRunwayReceiptIds = dedupeIds(valuation.stablePaperReceiptIds ?? []);
  const paperRunwayReceiptIds = dedupeIds(valuation.paperTotalReceiptIds ?? []);
  const realizableRunwayReceiptIds = dedupeIds(valuation.realizableTotalReceiptIds ?? []);
  const stableReceiptNote =
    stableRunwayReceiptIds.length > 0 ? ` [receipts:${stableRunwayReceiptIds.join(', ')}]` : '';

  let stableRunwayDeficitUsd = 0;

  if (!burnValid || stableRunwayMonths === null) {
    rules.push({
      ruleId: 'MIN_STABLE_RUNWAY',
      label: 'Minimum Stablecoin Runway',
      status: 'BLOCKED',
      actualValue: null,
      thresholdValue: policy.minStableRunwayMonths,
      unit: 'months',
      detail: `Monthly burn must be > $0 (received ${String(monthlyBurnUsd)}).${stableReceiptNote}`,
      citedReceiptIds: stableRunwayReceiptIds.length > 0 ? stableRunwayReceiptIds : undefined,
    });
  } else {
    const targetStableUsd = policy.minStableRunwayMonths * monthlyBurnUsd;
    stableRunwayDeficitUsd = Math.max(0, targetStableUsd - valuation.stablePaperUsd);
    const runwayBreach = stableRunwayMonths < policy.minStableRunwayMonths;

    rules.push({
      ruleId: 'MIN_STABLE_RUNWAY',
      label: 'Minimum Stablecoin Runway',
      status: runwayBreach ? 'BREACH' : 'PASS',
      actualValue: stableRunwayMonths,
      thresholdValue: policy.minStableRunwayMonths,
      unit: 'months',
      detail: `${runwayBreach
        ? `Stable runway ${stableRunwayMonths.toFixed(2)}m < ${policy.minStableRunwayMonths.toFixed(1)}m minimum; deficit $${stableRunwayDeficitUsd.toFixed(2)}.`
        : `Stable runway ${stableRunwayMonths.toFixed(2)}m meets ${policy.minStableRunwayMonths.toFixed(1)}m minimum.`}${stableReceiptNote}`,
      citedReceiptIds: stableRunwayReceiptIds.length > 0 ? stableRunwayReceiptIds : undefined,
    });
  }

  const activeAssets = valuation.assets.filter((asset) => asset.balance > 0);
  const volatileAssets = activeAssets.filter((asset) => !asset.isStablecoin);
  const excessByMint = new Map<string, number>();
  const exitRiskBlockedByMint = new Map<string, boolean>();
  const exitRiskUnverifiedByMint = new Map<string, boolean>();
  const priceDivByMint = new Map<string, boolean>();
  const blockedAssetSet = new Set<string>();

  const maxTop10HolderPct =
    policy.maxTop10HolderPct ?? DEFAULT_POLICY_CONFIG.maxTop10HolderPct ?? 60;
  const minGtScore = policy.minGtScore ?? DEFAULT_POLICY_CONFIG.minGtScore ?? 40;
  const maxSpotPoolDivergencePct =
    policy.maxSpotPoolDivergencePct ?? DEFAULT_POLICY_CONFIG.maxSpotPoolDivergencePct ?? 0.05;

  // Reference assets (SOL, stablecoins) still get an explicit EXIT_RISK EXEMPT row with numbers displayed
  for (const asset of activeAssets) {
    const exemptReason = getReferenceAssetExemptReason(asset);
    if (!exemptReason) {
      continue;
    }

    exitRiskBlockedByMint.set(asset.mint, false);
    exitRiskUnverifiedByMint.set(asset.mint, false);
    const infoReceipts = dedupeIds([asset.tokenInfoReceiptId, asset.chainReceiptId]);
    const infoReceiptNote =
      infoReceipts.length > 0 ? ` [receipts:${infoReceipts.join(', ')}]` : '';
    const numbersSummary = formatSecurityNumbersSummary(asset);
    const useScoreMetric = asset.gtScore !== undefined || asset.top10HolderPercent === undefined;

    rules.push({
      ruleId: 'EXIT_RISK',
      label: `Token Security Exit Risk (${asset.symbol})`,
      assetSymbol: asset.symbol,
      assetMint: asset.mint,
      status: 'EXEMPT',
      actualValue: useScoreMetric ? (asset.gtScore ?? null) : (asset.top10HolderPercent ?? null),
      thresholdValue: useScoreMetric ? minGtScore : maxTop10HolderPct,
      unit: useScoreMetric ? 'score' : 'percent',
      detail: `EXEMPT (${exemptReason}): ${numbersSummary}.${infoReceiptNote}`,
      citedReceiptIds: infoReceipts.length > 0 ? infoReceipts : undefined,
    });
  }

  for (const asset of volatileAssets) {
    const weightBreach =
      valuation.paperTotalUsd > 0 && asset.portfolioWeight > policy.maxSingleVolatileWeight;
    const excessUsd = weightBreach
      ? Math.max(0, asset.paperValueUsd - policy.maxSingleVolatileWeight * valuation.paperTotalUsd)
      : 0;
    excessByMint.set(asset.mint, excessUsd);

    const weightReceipts = dedupeIds(
      asset.weightReceiptIds && asset.weightReceiptIds.length > 0
        ? asset.weightReceiptIds
        : [asset.chainReceiptId, asset.spotPriceReceiptId, ...(valuation.paperTotalReceiptIds ?? [])],
    );
    const weightReceiptNote =
      weightReceipts.length > 0 ? ` [receipts:${weightReceipts.join(', ')}]` : '';

    rules.push({
      ruleId: 'MAX_SINGLE_VOLATILE_WEIGHT',
      label: `Max Volatile Weight (${asset.symbol})`,
      assetSymbol: asset.symbol,
      assetMint: asset.mint,
      status: weightBreach ? 'BREACH' : 'PASS',
      actualValue: asset.portfolioWeight,
      thresholdValue: policy.maxSingleVolatileWeight,
      unit: 'ratio',
      detail: `${weightBreach
        ? `${asset.symbol} weight ${(asset.portfolioWeight * 100).toFixed(2)}% > ${(policy.maxSingleVolatileWeight * 100).toFixed(2)}% cap; excess $${excessUsd.toFixed(2)}.`
        : `${asset.symbol} weight ${(asset.portfolioWeight * 100).toFixed(2)}% within ${(policy.maxSingleVolatileWeight * 100).toFixed(2)}% cap.`}${weightReceiptNote}`,
      citedReceiptIds: weightReceipts.length > 0 ? weightReceipts : undefined,
    });

    if (asset.isIlliquidExitBlocked) {
      blockedAssetSet.add(asset.symbol);
    }

    const liqReceipts = dedupeIds([asset.poolReceiptId, asset.chainReceiptId]);
    const liqReceiptNote = liqReceipts.length > 0 ? ` [receipts:${liqReceipts.join(', ')}]` : '';

    rules.push({
      ruleId: 'MIN_POOL_LIQUIDITY',
      label: `Minimum Pool Liquidity (${asset.symbol})`,
      assetSymbol: asset.symbol,
      assetMint: asset.mint,
      status: asset.isIlliquidExitBlocked ? 'BLOCKED' : 'PASS',
      actualValue: asset.poolLiquidityUsd,
      thresholdValue: policy.minPoolLiquidityUsd,
      unit: 'usd',
      detail: `${asset.isIlliquidExitBlocked
        ? `ILLIQUID_EXIT_BLOCKED: ${asset.symbol} pool liquidity $${asset.poolLiquidityUsd.toFixed(2)} < $${policy.minPoolLiquidityUsd.toFixed(2)} minimum; auto-drafting blocked.`
        : `${asset.symbol} pool liquidity $${asset.poolLiquidityUsd.toFixed(2)} >= $${policy.minPoolLiquidityUsd.toFixed(2)} minimum.`}${liqReceiptNote}`,
      citedReceiptIds: liqReceipts.length > 0 ? liqReceipts : undefined,
    });

    // EXIT_RISK deterministic security guardrail (non-reference volatile assets)
    if (!getReferenceAssetExemptReason(asset)) {
      const exitRiskTriggers: string[] = [];
      if (asset.mintAuthorityActive === true) {
        exitRiskTriggers.push('mintAuthorityActive=true');
      }
      if (asset.top10HolderPercent !== undefined && asset.top10HolderPercent > maxTop10HolderPct) {
        exitRiskTriggers.push(
          `top10HolderPercent=${asset.top10HolderPercent.toFixed(2)}% > ${maxTop10HolderPct}%`,
        );
      }
      if (asset.gtScore !== undefined && asset.gtScore < minGtScore) {
        exitRiskTriggers.push(`gtScore=${asset.gtScore.toFixed(1)} < ${minGtScore}`);
      }

      const missingSecurityFields: string[] = [];
      if (asset.mintAuthorityActive === undefined) {
        missingSecurityFields.push('mintAuthority');
      }
      if (asset.top10HolderPercent === undefined) {
        missingSecurityFields.push('top10HolderPercent');
      }
      if (asset.gtScore === undefined) {
        missingSecurityFields.push('gtScore');
      }

      const isExitRiskBlocked = exitRiskTriggers.length > 0;
      const isExitRiskUnverified = !isExitRiskBlocked && missingSecurityFields.length > 0;
      exitRiskBlockedByMint.set(asset.mint, isExitRiskBlocked);
      exitRiskUnverifiedByMint.set(asset.mint, isExitRiskUnverified);

      if (isExitRiskBlocked || isExitRiskUnverified) {
        blockedAssetSet.add(asset.symbol);
      }

      const infoReceipts = dedupeIds([asset.tokenInfoReceiptId, asset.chainReceiptId]);
      const infoReceiptNote =
        infoReceipts.length > 0 ? ` [receipts:${infoReceipts.join(', ')}]` : '';
      const gtScoreBelowMin = asset.gtScore !== undefined && asset.gtScore < minGtScore;
      const useScoreMetric =
        asset.top10HolderPercent === undefined ||
        (gtScoreBelowMin && asset.top10HolderPercent <= maxTop10HolderPct);
      const numbersSummary = formatSecurityNumbersSummary(asset);

      const status = isExitRiskBlocked
        ? 'BLOCKED'
        : isExitRiskUnverified
          ? 'UNVERIFIED'
          : 'PASS';

      const detail = isExitRiskBlocked
        ? `EXIT_RISK_BLOCKED: ${asset.symbol} flagged (${exitRiskTriggers.join(', ')}; ${numbersSummary}); auto-drafting blocked.${infoReceiptNote}`
        : isExitRiskUnverified
          ? `EXIT_RISK_UNVERIFIED: ${asset.symbol} missing/unknown ${missingSecurityFields.join(', ')} (${numbersSummary}); auto-drafting blocked.${infoReceiptNote}`
          : `${asset.symbol} security checks pass (${numbersSummary}).${infoReceiptNote}`;

      rules.push({
        ruleId: 'EXIT_RISK',
        label: `Token Security Exit Risk (${asset.symbol})`,
        assetSymbol: asset.symbol,
        assetMint: asset.mint,
        status,
        actualValue: useScoreMetric
          ? (asset.gtScore ?? null)
          : (asset.top10HolderPercent ?? null),
        thresholdValue: useScoreMetric ? minGtScore : maxTop10HolderPct,
        unit: useScoreMetric ? 'score' : 'percent',
        detail,
        citedReceiptIds: infoReceipts.length > 0 ? infoReceipts : undefined,
      });
    }

    // PRICE_DIVERGENCE guardrail: compare spot price vs deepest pool price (log both prices, timestamps, pool address)
    if (asset.priceUsd > 0 && asset.poolPriceUsd !== undefined && asset.poolPriceUsd > 0) {
      const divergence = Math.abs(asset.priceUsd - asset.poolPriceUsd) / asset.priceUsd;
      const isPriceDivergenceBlocked = divergence > maxSpotPoolDivergencePct;
      priceDivByMint.set(asset.mint, isPriceDivergenceBlocked);
      if (isPriceDivergenceBlocked) {
        blockedAssetSet.add(asset.symbol);
      }

      const divReceipts = dedupeIds([asset.spotPriceReceiptId, asset.poolReceiptId]);
      const divReceiptNote =
        divReceipts.length > 0 ? ` [receipts:${divReceipts.join(', ')}]` : '';
      const spotAt = asset.spotPriceTimestampUtc ?? 'N/A';
      const poolAt = asset.poolTimestampUtc ?? 'N/A';
      const poolAddr = asset.poolAddress ?? 'N/A';
      const evidenceCtx = `spot=$${asset.priceUsd.toFixed(6)} (${spotAt}) vs pool=$${asset.poolPriceUsd.toFixed(6)} (${poolAt}), poolAddr=${poolAddr}`;

      rules.push({
        ruleId: 'PRICE_DIVERGENCE',
        label: `Spot vs. Pool Price Divergence (${asset.symbol})`,
        assetSymbol: asset.symbol,
        assetMint: asset.mint,
        status: isPriceDivergenceBlocked ? 'BLOCKED' : 'PASS',
        actualValue: divergence,
        thresholdValue: maxSpotPoolDivergencePct,
        unit: 'ratio',
        detail: isPriceDivergenceBlocked
          ? `PRICE_DIVERGENCE_BLOCKED: ${asset.symbol} ${evidenceCtx}, divergence ${(divergence * 100).toFixed(2)}% > ${(maxSpotPoolDivergencePct * 100).toFixed(2)}% limit; auto-drafting blocked.${divReceiptNote}`
          : `${asset.symbol} ${evidenceCtx}, divergence ${(divergence * 100).toFixed(2)}% <= ${(maxSpotPoolDivergencePct * 100).toFixed(2)}% limit.${divReceiptNote}`,
        citedReceiptIds: divReceipts.length > 0 ? divReceipts : undefined,
      });
    } else {
      priceDivByMint.set(asset.mint, false);
    }
  }

  const blockedAssets = Array.from(blockedAssetSet);

  const additionalTrimByMint = new Map<string, number>();
  let totalExcessUsd = 0;
  for (const excess of excessByMint.values()) {
    totalExcessUsd += excess;
  }

  let remainingDeficit = Math.max(0, stableRunwayDeficitUsd - totalExcessUsd);

  if (remainingDeficit > 0) {
    const sortedByDepth = [...volatileAssets].sort((a, b) => {
      if (b.quoteReserveUsd !== a.quoteReserveUsd) {
        return b.quoteReserveUsd - a.quoteReserveUsd;
      }
      if (b.paperValueUsd !== a.paperValueUsd) {
        return b.paperValueUsd - a.paperValueUsd;
      }
      return a.symbol.localeCompare(b.symbol);
    });

    for (const asset of sortedByDepth) {
      if (remainingDeficit <= 0) {
        break;
      }
      if (
        asset.isIlliquidExitBlocked ||
        exitRiskBlockedByMint.get(asset.mint) ||
        exitRiskUnverifiedByMint.get(asset.mint) ||
        priceDivByMint.get(asset.mint) ||
        asset.priceUsd <= 0 ||
        asset.quoteReserveUsd <= 0 ||
        asset.effectiveDailyVolumeUsd <= 0
      ) {
        continue;
      }
      const alreadyAssigned = excessByMint.get(asset.mint) ?? 0;
      const availableBalanceUsd = Math.max(0, asset.paperValueUsd - alreadyAssigned);
      if (availableBalanceUsd <= 0) {
        continue;
      }
      const added = Math.min(remainingDeficit, availableBalanceUsd);
      additionalTrimByMint.set(asset.mint, added);
      remainingDeficit -= added;
    }
  }

  const trimAllocations: TargetTrimAllocation[] = volatileAssets.map((asset) => {
    const concentrationExcessUsd = excessByMint.get(asset.mint) ?? 0;
    const additionalRunwayTrimUsd = additionalTrimByMint.get(asset.mint) ?? 0;
    return {
      mint: asset.mint,
      symbol: asset.symbol,
      balance: asset.balance,
      priceUsd: asset.priceUsd,
      paperValueUsd: asset.paperValueUsd,
      portfolioWeight: asset.portfolioWeight,
      concentrationExcessUsd,
      additionalRunwayTrimUsd,
      targetTrimUsd: concentrationExcessUsd + additionalRunwayTrimUsd,
      poolLiquidityUsd: asset.poolLiquidityUsd,
      quoteReserveUsd: asset.quoteReserveUsd,
      poolVolume24hUsd: asset.poolVolume24hUsd,
      medianDailyVolume7dUsd: asset.medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd: asset.effectiveDailyVolumeUsd,
      volumeBasis: asset.volumeBasis,
      isIlliquidExitBlocked: asset.isIlliquidExitBlocked,
      isExitRiskBlocked: exitRiskBlockedByMint.get(asset.mint) ?? false,
      isExitRiskUnverified: exitRiskUnverifiedByMint.get(asset.mint) ?? false,
      isPriceDivergenceBlocked: priceDivByMint.get(asset.mint) ?? false,
      citedReceiptIds: dedupeIds([
        asset.chainReceiptId,
        asset.spotPriceReceiptId,
        asset.poolReceiptId,
        asset.ohlcvReceiptId,
        asset.tokenInfoReceiptId,
      ]),
    };
  });

  const hasBlockedExit = blockedAssets.length > 0;
  const hasBreach = rules.some((rule) => rule.status === 'BREACH');
  const hasBlockedRule = rules.some(
    (rule) => rule.status === 'BLOCKED' || rule.status === 'UNVERIFIED',
  );

  let overallStatus: OverallPolicyStatus = 'COMPLIANT';
  if (hasBlockedRule) {
    overallStatus = 'BLOCKED';
  } else if (hasBreach) {
    overallStatus = 'BREACH';
  }

  return {
    overallStatus,
    monthlyBurnUsd,
    burnValid,
    stableRunwayMonths,
    paperRunwayMonths,
    realizableRunwayMonths,
    stableRunwayReceiptIds,
    paperRunwayReceiptIds,
    realizableRunwayReceiptIds,
    stableRunwayDeficitUsd,
    unallocatedDeficitUsd: Math.max(0, remainingDeficit),
    hasBlockedExit,
    blockedAssets,
    rules,
    trimAllocations,
  };
}
