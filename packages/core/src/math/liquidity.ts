import {
  DEFAULT_POLICY_CONFIG,
  TreasuryAssetInputSchema,
  type AssetValuation,
  type PolicyConfig,
  type PortfolioValuation,
  type TreasuryAssetInput,
} from '../types';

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

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

/**
 * Constant-product AMM price impact:
 * - 0 for stablecoins or non-positive trade sizes
 * - 1 (100% haircut) when quote-side depth R_i <= 0
 * - deltaV / (R_i + deltaV) otherwise
 */
export function computeAmmImpact(
  deltaVUsd: number,
  quoteReserveUsd: number,
  isStablecoin = false,
): number {
  if (isStablecoin || !Number.isFinite(deltaVUsd) || deltaVUsd <= 0) {
    return 0;
  }
  if (!Number.isFinite(quoteReserveUsd) || quoteReserveUsd <= 0) {
    return 1;
  }
  const impact = deltaVUsd / (quoteReserveUsd + deltaVUsd);
  return Math.min(1, Math.max(0, impact));
}

/**
 * Computes realizable USD value after instant liquidation impact.
 */
export function computeRealizableValueUsd(
  paperValueUsd: number,
  quoteReserveUsd: number,
  isStablecoin = false,
): number {
  const safeValue = sanitizeNonNegative(paperValueUsd);
  if (safeValue === 0) {
    return 0;
  }
  const impact = computeAmmImpact(safeValue, quoteReserveUsd, isStablecoin);
  return safeValue * (1 - impact);
}

/**
 * Valuates all treasury holdings with paper USD value, portfolio weights,
 * AMM quote-side depth (R_i = L_i / 2), realizable value, and liquidity haircut.
 */
export function valuatePortfolio(
  rawAssets: readonly TreasuryAssetInput[],
  policy: PolicyConfig = DEFAULT_POLICY_CONFIG,
): PortfolioValuation {
  const preliminary = rawAssets.map((raw) => {
    const asset = TreasuryAssetInputSchema.parse(raw);
    const balance = sanitizeNonNegative(asset.balance);
    const priceUsd = sanitizeNonNegative(asset.priceUsd);
    const paperValueUsd = balance * priceUsd;
    const poolLiquidityUsd = asset.isStablecoin ? 0 : sanitizeNonNegative(asset.poolLiquidityUsd);
    const quoteReserveUsd = asset.isStablecoin ? 0 : poolLiquidityUsd / 2;
    const poolVolume24hUsd = asset.isStablecoin ? 0 : sanitizeNonNegative(asset.poolVolume24hUsd);
    const hasMedian7d =
      !asset.isStablecoin &&
      asset.medianDailyVolume7dUsd !== undefined &&
      Number.isFinite(asset.medianDailyVolume7dUsd) &&
      asset.medianDailyVolume7dUsd >= 0;
    const medianDailyVolume7dUsd = hasMedian7d ? asset.medianDailyVolume7dUsd : undefined;
    const effectiveDailyVolumeUsd = asset.isStablecoin
      ? 0
      : medianDailyVolume7dUsd !== undefined
        ? Math.min(poolVolume24hUsd, medianDailyVolume7dUsd)
        : poolVolume24hUsd;
    const volumeBasis: 'min(vol24h, median7d)' | 'vol24h_fallback' =
      medianDailyVolume7dUsd !== undefined ? 'min(vol24h, median7d)' : 'vol24h_fallback';

    const fullLiquidationImpact = computeAmmImpact(
      paperValueUsd,
      quoteReserveUsd,
      asset.isStablecoin,
    );
    const realizableValueUsd = computeRealizableValueUsd(
      paperValueUsd,
      quoteReserveUsd,
      asset.isStablecoin,
    );
    const liquidityHaircutUsd = Math.max(0, paperValueUsd - realizableValueUsd);
    const isIlliquidExitBlocked =
      !asset.isStablecoin && balance > 0 && poolLiquidityUsd < policy.minPoolLiquidityUsd;

    const receiptIds = dedupeIds([
      asset.chainReceiptId,
      asset.spotPriceReceiptId,
      asset.poolReceiptId,
      asset.tokenInfoReceiptId,
      asset.ohlcvReceiptId,
      ...asset.receiptIds,
    ]);
    const haircutReceiptIds = asset.isStablecoin
      ? dedupeIds([asset.chainReceiptId, asset.spotPriceReceiptId])
      : dedupeIds([asset.chainReceiptId, asset.spotPriceReceiptId, asset.poolReceiptId]);

    return {
      mint: asset.mint,
      symbol: asset.symbol,
      name: asset.name ?? asset.symbol,
      decimals: asset.decimals,
      balance,
      priceUsd,
      isStablecoin: asset.isStablecoin,
      paperValueUsd,
      poolLiquidityUsd,
      quoteReserveUsd,
      poolVolume24hUsd,
      medianDailyVolume7dUsd,
      effectiveDailyVolumeUsd,
      volumeBasis,
      poolPriceUsd: asset.poolPriceUsd,
      fullLiquidationImpact,
      realizableValueUsd,
      liquidityHaircutUsd,
      isIlliquidExitBlocked,
      poolAddress: asset.poolAddress,
      dexId: asset.dexId,
      realizedVolatility7dPct: asset.realizedVolatility7dPct,
      gtScore: asset.gtScore,
      mintAuthorityActive: asset.mintAuthorityActive,
      top10HolderPercent: asset.top10HolderPercent,
      spotPriceReceiptId: asset.spotPriceReceiptId,
      poolReceiptId: asset.poolReceiptId,
      tokenInfoReceiptId: asset.tokenInfoReceiptId,
      ohlcvReceiptId: asset.ohlcvReceiptId,
      chainReceiptId: asset.chainReceiptId,
      spotPriceTimestampUtc: asset.spotPriceTimestampUtc,
      poolTimestampUtc: asset.poolTimestampUtc,
      haircutReceiptIds,
      receiptIds,
    };
  });

  let paperTotalUsd = 0;
  let stablePaperUsd = 0;
  let volatilePaperUsd = 0;
  let realizableTotalUsd = 0;

  const paperTotalIdsRaw: Array<string | undefined> = [];
  const stablePaperIdsRaw: Array<string | undefined> = [];
  const realizableTotalIdsRaw: Array<string | undefined> = [];
  const liquidityHaircutIdsRaw: Array<string | undefined> = [];

  for (const item of preliminary) {
    paperTotalUsd += item.paperValueUsd;
    realizableTotalUsd += item.realizableValueUsd;
    paperTotalIdsRaw.push(item.chainReceiptId, item.spotPriceReceiptId);
    realizableTotalIdsRaw.push(
      item.chainReceiptId,
      item.spotPriceReceiptId,
      item.isStablecoin ? undefined : item.poolReceiptId,
    );
    if (item.isStablecoin) {
      stablePaperUsd += item.paperValueUsd;
      stablePaperIdsRaw.push(item.chainReceiptId, item.spotPriceReceiptId);
    } else {
      volatilePaperUsd += item.paperValueUsd;
      liquidityHaircutIdsRaw.push(
        item.chainReceiptId,
        item.spotPriceReceiptId,
        item.poolReceiptId,
      );
    }
  }

  const paperTotalReceiptIds = dedupeIds(paperTotalIdsRaw);
  const stablePaperReceiptIds = dedupeIds(stablePaperIdsRaw);
  const realizableTotalReceiptIds = dedupeIds(realizableTotalIdsRaw);
  const liquidityHaircutReceiptIds = dedupeIds(liquidityHaircutIdsRaw);

  const assets: AssetValuation[] = preliminary.map((item) => ({
    ...item,
    portfolioWeight: paperTotalUsd > 0 ? item.paperValueUsd / paperTotalUsd : 0,
    weightReceiptIds: dedupeIds([
      item.chainReceiptId,
      item.spotPriceReceiptId,
      ...paperTotalReceiptIds,
    ]),
  }));

  const liquidityHaircutUsd = Math.max(0, paperTotalUsd - realizableTotalUsd);
  const liquidityHaircutPct = paperTotalUsd > 0 ? (liquidityHaircutUsd / paperTotalUsd) * 100 : 0;

  return {
    assets,
    paperTotalUsd,
    stablePaperUsd,
    volatilePaperUsd,
    realizableTotalUsd,
    liquidityHaircutUsd,
    liquidityHaircutPct,
    paperTotalReceiptIds,
    stablePaperReceiptIds,
    realizableTotalReceiptIds,
    liquidityHaircutReceiptIds,
  };
}
