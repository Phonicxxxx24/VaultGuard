import { z } from 'zod';

export const OperatingModeSchema = z.enum(['devnet', 'mainnet']);
export type OperatingMode = z.infer<typeof OperatingModeSchema>;

export const DataReceiptSchema = z.object({
  id: z.string().min(1),
  endpoint: z.string().min(1),
  params: z.record(z.unknown()),
  fetchedAtUtc: z.string().datetime(),
  summaryValue: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type DataReceipt = z.infer<typeof DataReceiptSchema>;

export const PolicyConfigSchema = z.object({
  minStableRunwayMonths: z.number().positive(),
  maxSingleVolatileWeight: z.number().gt(0).lt(1),
  maxImpactPerTranche: z.number().gt(0).lt(1),
  maxDailyVolumeShare: z.number().gt(0).lte(1),
  minPoolLiquidityUsd: z.number().nonnegative(),
  maxTop10HolderPct: z.number().gt(0).lte(100).optional(),
  minGtScore: z.number().min(0).lte(100).optional(),
  maxSpotPoolDivergencePct: z.number().gt(0).lt(1).optional(),
});
export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  minStableRunwayMonths: 6.0,
  maxSingleVolatileWeight: 0.35,
  maxImpactPerTranche: 0.015,
  maxDailyVolumeShare: 0.05,
  minPoolLiquidityUsd: 50_000,
  maxTop10HolderPct: 60,
  minGtScore: 40,
  maxSpotPoolDivergencePct: 0.05,
};

export const DevnetFeedMappingSchema = z.object({
  symbol: z.string().min(1),
  name: z.string().min(1),
  devnetMint: z.string(),
  mainnetCoinGeckoMint: z.string().min(1),
  decimals: z.number().int().nonnegative(),
  isStablecoin: z.boolean(),
});
export type DevnetFeedMapping = z.infer<typeof DevnetFeedMappingSchema>;

export const RuntimePolicyConfigSchema = z.object({
  schemaVersion: z.number().int().positive(),
  mode: OperatingModeSchema,
  monthlyBurnUsd: z.number().positive(),
  policy: PolicyConfigSchema,
  stablecoinMints: z.array(z.string().min(1)),
  devnetFeedMappings: z.array(DevnetFeedMappingSchema),
});
export type RuntimePolicyConfig = z.infer<typeof RuntimePolicyConfigSchema>;

export const TreasuryAssetInputSchema = z.object({
  mint: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1).optional(),
  decimals: z.number().int().nonnegative().default(6),
  balance: z.number(),
  priceUsd: z.number(),
  isStablecoin: z.boolean(),
  poolLiquidityUsd: z.number().default(0),
  poolVolume24hUsd: z.number().default(0),
  medianDailyVolume7dUsd: z.number().nonnegative().optional(),
  poolPriceUsd: z.number().nonnegative().optional(),
  poolAddress: z.string().optional(),
  dexId: z.string().optional(),
  realizedVolatility7dPct: z.number().optional(),
  gtScore: z.number().optional(),
  mintAuthorityActive: z.boolean().optional(),
  top10HolderPercent: z.number().nonnegative().optional(),
  spotPriceReceiptId: z.string().optional(),
  poolReceiptId: z.string().optional(),
  tokenInfoReceiptId: z.string().optional(),
  ohlcvReceiptId: z.string().optional(),
  chainReceiptId: z.string().optional(),
  spotPriceTimestampUtc: z.string().optional(),
  poolTimestampUtc: z.string().optional(),
  receiptIds: z.array(z.string()).default([]),
});
export type TreasuryAssetInput = z.input<typeof TreasuryAssetInputSchema>;

export const AssetValuationSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().int().nonnegative(),
  balance: z.number(),
  priceUsd: z.number(),
  isStablecoin: z.boolean(),
  paperValueUsd: z.number(),
  portfolioWeight: z.number(),
  poolLiquidityUsd: z.number(),
  quoteReserveUsd: z.number(),
  poolVolume24hUsd: z.number(),
  medianDailyVolume7dUsd: z.number().nonnegative().optional(),
  effectiveDailyVolumeUsd: z.number().nonnegative(),
  volumeBasis: z.enum(['min(vol24h, median7d)', 'vol24h_fallback']),
  poolPriceUsd: z.number().nonnegative().optional(),
  fullLiquidationImpact: z.number(),
  realizableValueUsd: z.number(),
  liquidityHaircutUsd: z.number(),
  isIlliquidExitBlocked: z.boolean(),
  poolAddress: z.string().optional(),
  dexId: z.string().optional(),
  realizedVolatility7dPct: z.number().optional(),
  gtScore: z.number().optional(),
  mintAuthorityActive: z.boolean().optional(),
  top10HolderPercent: z.number().nonnegative().optional(),
  spotPriceReceiptId: z.string().optional(),
  poolReceiptId: z.string().optional(),
  tokenInfoReceiptId: z.string().optional(),
  ohlcvReceiptId: z.string().optional(),
  chainReceiptId: z.string().optional(),
  spotPriceTimestampUtc: z.string().optional(),
  poolTimestampUtc: z.string().optional(),
  weightReceiptIds: z.array(z.string()).default([]),
  haircutReceiptIds: z.array(z.string()).default([]),
  receiptIds: z.array(z.string()),
});
export type AssetValuation = z.infer<typeof AssetValuationSchema>;

export const PortfolioValuationSchema = z.object({
  assets: z.array(AssetValuationSchema),
  paperTotalUsd: z.number(),
  stablePaperUsd: z.number(),
  volatilePaperUsd: z.number(),
  realizableTotalUsd: z.number(),
  liquidityHaircutUsd: z.number(),
  liquidityHaircutPct: z.number(),
  paperTotalReceiptIds: z.array(z.string()).default([]),
  stablePaperReceiptIds: z.array(z.string()).default([]),
  realizableTotalReceiptIds: z.array(z.string()).default([]),
  liquidityHaircutReceiptIds: z.array(z.string()).default([]),
});
export type PortfolioValuation = z.infer<typeof PortfolioValuationSchema>;

export const RuleStatusSchema = z.enum(['PASS', 'BREACH', 'BLOCKED', 'EXEMPT', 'UNVERIFIED']);
export type RuleStatus = z.infer<typeof RuleStatusSchema>;

export const PolicyRuleIdSchema = z.enum([
  'MIN_STABLE_RUNWAY',
  'MAX_SINGLE_VOLATILE_WEIGHT',
  'MIN_POOL_LIQUIDITY',
  'EXIT_RISK',
  'PRICE_DIVERGENCE',
]);
export type PolicyRuleId = z.infer<typeof PolicyRuleIdSchema>;

export const PolicyRuleResultSchema = z.object({
  ruleId: PolicyRuleIdSchema,
  label: z.string(),
  assetSymbol: z.string().optional(),
  assetMint: z.string().optional(),
  status: RuleStatusSchema,
  actualValue: z.number().nullable(),
  thresholdValue: z.number(),
  unit: z.enum(['months', 'ratio', 'usd', 'percent', 'score']),
  detail: z.string(),
  citedReceiptIds: z.array(z.string()).optional(),
});
export type PolicyRuleResult = z.infer<typeof PolicyRuleResultSchema>;

export const TargetTrimAllocationSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  balance: z.number(),
  priceUsd: z.number(),
  paperValueUsd: z.number(),
  portfolioWeight: z.number(),
  concentrationExcessUsd: z.number(),
  additionalRunwayTrimUsd: z.number(),
  targetTrimUsd: z.number(),
  poolLiquidityUsd: z.number(),
  quoteReserveUsd: z.number(),
  poolVolume24hUsd: z.number(),
  medianDailyVolume7dUsd: z.number().nonnegative().optional(),
  effectiveDailyVolumeUsd: z.number().nonnegative().optional(),
  volumeBasis: z.enum(['min(vol24h, median7d)', 'vol24h_fallback']).optional(),
  isIlliquidExitBlocked: z.boolean(),
  isExitRiskBlocked: z.boolean().optional(),
  isExitRiskUnverified: z.boolean().optional(),
  isPriceDivergenceBlocked: z.boolean().optional(),
  citedReceiptIds: z.array(z.string()).optional(),
});
export type TargetTrimAllocation = z.infer<typeof TargetTrimAllocationSchema>;

export const OverallPolicyStatusSchema = z.enum(['COMPLIANT', 'BREACH', 'BLOCKED']);
export type OverallPolicyStatus = z.infer<typeof OverallPolicyStatusSchema>;

export const PolicyEvaluationSchema = z.object({
  overallStatus: OverallPolicyStatusSchema,
  monthlyBurnUsd: z.number(),
  burnValid: z.boolean(),
  stableRunwayMonths: z.number().nullable(),
  paperRunwayMonths: z.number().nullable(),
  realizableRunwayMonths: z.number().nullable(),
  stableRunwayReceiptIds: z.array(z.string()).default([]),
  paperRunwayReceiptIds: z.array(z.string()).default([]),
  realizableRunwayReceiptIds: z.array(z.string()).default([]),
  stableRunwayDeficitUsd: z.number(),
  unallocatedDeficitUsd: z.number(),
  hasBlockedExit: z.boolean(),
  blockedAssets: z.array(z.string()),
  rules: z.array(PolicyRuleResultSchema),
  trimAllocations: z.array(TargetTrimAllocationSchema),
});
export type PolicyEvaluation = z.infer<typeof PolicyEvaluationSchema>;

export const ExecutionTrancheSchema = z.object({
  trancheNumber: z.number().int().positive(),
  totalTranches: z.number().int().positive(),
  usdAmount: z.number().nonnegative(),
  tokenAmount: z.number().nonnegative(),
  estimatedImpact: z.number().min(0).max(1),
  estimatedImpactPct: z.number().min(0).max(100),
  estimatedSlippageUsd: z.number().nonnegative(),
  volumeShare: z.number().nonnegative(),
});
export type ExecutionTranche = z.infer<typeof ExecutionTrancheSchema>;

export const TrancheBlockReasonSchema = z.enum([
  'ILLIQUID_EXIT_BLOCKED',
  'EXIT_RISK_BLOCKED',
  'EXIT_RISK_UNVERIFIED',
  'PRICE_DIVERGENCE_BLOCKED',
  'ZERO_OR_NEGATIVE_PRICE',
  'ZERO_SAFE_CAPACITY',
]);
export type TrancheBlockReason = z.infer<typeof TrancheBlockReasonSchema>;

export const AssetTranchePlanSchema = z.object({
  mint: z.string(),
  symbol: z.string(),
  priceUsd: z.number(),
  targetTrimUsd: z.number().nonnegative(),
  targetTrimTokens: z.number().nonnegative(),
  quoteReserveUsd: z.number().nonnegative(),
  poolLiquidityUsd: z.number().nonnegative(),
  poolVolume24hUsd: z.number().nonnegative(),
  medianDailyVolume7dUsd: z.number().nonnegative().optional(),
  effectiveDailyVolumeUsd: z.number().nonnegative(),
  volumeBasis: z.enum(['min(vol24h, median7d)', 'vol24h_fallback']),
  naiveImpact: z.number().min(0).max(1),
  naiveImpactPct: z.number().min(0).max(100),
  naiveBlockedByImpact: z.boolean(),
  naiveSlippageUsd: z.number().nonnegative(),
  maxSafeTrancheUsd: z.number().nonnegative(),
  chunkSizeUsd: z.number().nonnegative(),
  trancheCount: z.number().int().nonnegative(),
  tranches: z.array(ExecutionTrancheSchema),
  maxTrancheImpact: z.number().min(0).max(1),
  maxTrancheImpactPct: z.number().min(0).max(100),
  tranchedSlippageUsd: z.number().nonnegative(),
  slippageSavedUsd: z.number().nonnegative(),
  blocked: z.boolean(),
  blockReason: TrancheBlockReasonSchema.optional(),
  citedReceiptIds: z.array(z.string()).default([]),
});
export type AssetTranchePlan = z.infer<typeof AssetTranchePlanSchema>;

export const TranchePlanSummarySchema = z.object({
  plans: z.array(AssetTranchePlanSchema),
  totalTargetTrimUsd: z.number().nonnegative(),
  totalNaiveSlippageUsd: z.number().nonnegative(),
  totalTranchedSlippageUsd: z.number().nonnegative(),
  totalSlippageSavedUsd: z.number().nonnegative(),
  hasBlockedPlan: z.boolean(),
});
export type TranchePlanSummary = z.infer<typeof TranchePlanSummarySchema>;

export const TreasuryBriefSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  bulletPoints: z.array(z.string()),
  citedReceiptIds: z.array(z.string()),
  receiptBundleSha256: z.string(),
});
export type TreasuryBrief = z.infer<typeof TreasuryBriefSchema>;

export const TreasuryEvaluationResultSchema = z.object({
  evaluatedAtUtc: z.string().datetime(),
  mode: OperatingModeSchema,
  multisigPda: z.string().optional(),
  vaultPda: z.string().optional(),
  policy: PolicyConfigSchema,
  valuation: PortfolioValuationSchema,
  policyEvaluation: PolicyEvaluationSchema,
  trancheSummary: TranchePlanSummarySchema,
  brief: TreasuryBriefSchema,
  receipts: z.array(DataReceiptSchema),
});
export type TreasuryEvaluationResult = z.infer<typeof TreasuryEvaluationResultSchema>;
