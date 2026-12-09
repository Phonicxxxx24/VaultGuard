import fs from 'node:fs';
import path from 'node:path';
import { PublicKey } from '@solana/web3.js';
import {
  fetchSolanaMarketSnapshot,
  type SolanaAssetMarketSnapshot,
} from './coingecko/marketData';
import { valuatePortfolio } from './math/liquidity';
import { evaluatePolicy } from './math/policy';
import { buildTranchePlanSummary } from './math/tranches';
import { generateTreasuryBrief } from './narrator/explainer';
import { buildReceiptBundleHash, formatMemoTag } from './receipts';
import {
  SolanaConfigError,
  SolanaRpcUnavailableError,
  createSolanaConnection,
  parsePublicKey,
  parseSecretKeyFromEnv,
  withSolanaRpcErrorHandling,
} from './solana/connection';
import {
  buildUnsignedProposalPreview,
  submitAgentRebalanceProposal,
  type ProposeTrancheResult,
  type UnsignedProposalPreview,
} from './solana/squadsClient';
import {
  readSquadsVaultHoldings,
  type VaultHolding,
  type VaultHoldingsSnapshot,
} from './solana/vaultReader';
import {
  RuntimePolicyConfigSchema,
  type AssetTranchePlan,
  type DataReceipt,
  type OperatingMode,
  type RuntimePolicyConfig,
  type TreasuryAssetInput,
  type TreasuryEvaluationResult,
} from './types';

export interface TraceStep {
  step: string;
  status: 'OK' | 'WARN' | 'UNAVAILABLE' | 'SKIPPED';
  detail: string;
  durationMs: number;
  timestampUtc: string;
}

export type EvaluateTreasuryOutcome =
  | {
      status: 'OK';
      result: TreasuryEvaluationResult;
      holdingsSnapshot: VaultHoldingsSnapshot;
      marketSnapshots: Record<string, SolanaAssetMarketSnapshot>;
      unsignedProposalPreview: UnsignedProposalPreview | null;
      traceSteps: TraceStep[];
    }
  | {
      status: 'UNAVAILABLE';
      mode: OperatingMode;
      endpoint: string;
      reason: string;
      retryAfterMs: number;
      receipts: DataReceipt[];
      traceSteps: TraceStep[];
    };

export type ProposeRebalanceOutcome =
  | {
      status: 'PROPOSED';
      evaluation: TreasuryEvaluationResult;
      selectedPlan: AssetTranchePlan;
      proposal: Extract<ProposeTrancheResult, { skipped: false }>;
      traceSteps: TraceStep[];
    }
  | {
      status: 'SKIPPED';
      reason:
        | 'COMPLIANT'
        | 'NO_TRANCHE_NEEDED'
        | 'ILLIQUID_EXIT_BLOCKED'
        | 'EXIT_RISK_BLOCKED'
        | 'EXIT_RISK_UNVERIFIED'
        | 'PRICE_DIVERGENCE_BLOCKED'
        | 'ACTIVE_PROPOSAL_EXISTS'
        | 'DRY_RUN';
      evaluation: TreasuryEvaluationResult;
      selectedPlan: AssetTranchePlan | null;
      existingTransactionIndex?: number;
      existingProposalPda?: string;
      memoTag?: string;
      traceSteps: TraceStep[];
    }
  | {
      status: 'UNAVAILABLE';
      endpoint: string;
      reason: string;
      retryAfterMs: number;
      receipts: DataReceipt[];
      traceSteps: TraceStep[];
    };

function findWorkspaceRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(current, 'policy.config.json')) ||
      fs.existsSync(path.join(current, 'policy.config.example.json'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

export function loadRuntimePolicyConfig(workspaceRoot = findWorkspaceRoot()): RuntimePolicyConfig {
  const activePath = path.join(workspaceRoot, 'policy.config.json');
  const examplePath = path.join(workspaceRoot, 'policy.config.example.json');
  const targetPath = fs.existsSync(activePath) ? activePath : examplePath;

  if (!fs.existsSync(targetPath)) {
    throw new Error(
      `Missing policy configuration. Neither ${activePath} nor ${examplePath} exists.`,
    );
  }

  const raw = JSON.parse(fs.readFileSync(targetPath, 'utf8')) as unknown;
  return RuntimePolicyConfigSchema.parse(raw);
}

export interface EvaluateTreasuryOptions {
  mode: OperatingMode;
  multisigPda?: string;
  monthlyBurnUsd?: number;
  includeOhlcv?: boolean;
  customRpcUrl?: string;
}

/**
 * Orchestrates live Solana Vault 0 reading, CoinGecko Analyst data fetching,
 * deterministic valuation/policy/tranche math, and receipt-cited brief generation.
 */
export async function evaluateTreasury(
  options: EvaluateTreasuryOptions,
): Promise<EvaluateTreasuryOutcome> {
  const traceSteps: TraceStep[] = [];
  const config = loadRuntimePolicyConfig();
  const mode = options.mode;
  const monthlyBurnUsd =
    options.monthlyBurnUsd !== undefined && Number.isFinite(options.monthlyBurnUsd)
      ? options.monthlyBurnUsd
      : config.monthlyBurnUsd;

  const targetAddressStr =
    options.multisigPda?.trim() ||
    (mode === 'devnet' ? process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() : undefined);

  if (!targetAddressStr) {
    throw new SolanaConfigError(
      mode === 'devnet'
        ? 'Missing SQUADS_DEVNET_MULTISIG_PDA in environment. Run npm run setup:devnet first.'
        : 'Mainnet mode requires a Squads v4 Multisig PDA address.',
      'MISSING_MULTISIG_PDA',
    );
  }

  const targetPubkey = parsePublicKey(targetAddressStr, 'multisigPda');
  const connection = createSolanaConnection(mode, 'confirmed', options.customRpcUrl);

  // Step 1: Read Vault 0 balances + chain receipt (slot, vault, token accounts)
  const tVaultStart = Date.now();
  let holdingsSnapshot: VaultHoldingsSnapshot;
  try {
    holdingsSnapshot = await readSquadsVaultHoldings({
      connection,
      mode,
      address: targetPubkey,
      config,
    });
  } catch (err) {
    if (err instanceof SolanaRpcUnavailableError) {
      traceSteps.push({
        step: 'Vault Read',
        status: 'UNAVAILABLE',
        detail: err.message,
        durationMs: Date.now() - tVaultStart,
        timestampUtc: new Date().toISOString(),
      });
      return {
        status: 'UNAVAILABLE',
        mode,
        endpoint: err.endpoint,
        reason: err.message,
        retryAfterMs: err.retryAfterMs,
        receipts: [],
        traceSteps,
      };
    }
    throw err;
  }

  traceSteps.push({
    step: 'Vault Read',
    status: 'OK',
    detail: `Read ${holdingsSnapshot.holdings.length} asset(s) from Vault ${holdingsSnapshot.vaultPda} at slot ${holdingsSnapshot.slot} on ${mode} [${holdingsSnapshot.chainReceipt.id}].`,
    durationMs: Date.now() - tVaultStart,
    timestampUtc: new Date().toISOString(),
  });

  if (holdingsSnapshot.holdings.length === 0) {
    return {
      status: 'UNAVAILABLE',
      mode,
      endpoint: 'solana.vaultReader',
      reason: `Vault ${holdingsSnapshot.vaultPda} holds 0 SOL and 0 SPL tokens on ${mode}.`,
      retryAfterMs: 15_000,
      receipts: [holdingsSnapshot.chainReceipt],
      traceSteps,
    };
  }

  // Step 2: Fetch CoinGecko prices, deepest valid pools, token info, and OHLCV
  const tCgStart = Date.now();
  const stablecoinFeedMints = new Set<string>(config.stablecoinMints);
  for (const h of holdingsSnapshot.holdings) {
    if (h.isStablecoin) {
      stablecoinFeedMints.add(h.feedMint);
    }
  }

  const feedMints = Array.from(new Set(holdingsSnapshot.holdings.map((h) => h.feedMint)));
  const marketRes = await fetchSolanaMarketSnapshot(feedMints, {
    stablecoinMints: stablecoinFeedMints,
    includeOhlcv: options.includeOhlcv ?? true,
  });

  if (marketRes.status !== 'OK') {
    const retryAfterMs = marketRes.reason.includes('429') ? 60_000 : 15_000;
    traceSteps.push({
      step: 'CoinGecko Pools',
      status: 'UNAVAILABLE',
      detail: marketRes.reason,
      durationMs: Date.now() - tCgStart,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'UNAVAILABLE',
      mode,
      endpoint: marketRes.endpoint,
      reason: marketRes.reason,
      retryAfterMs,
      receipts: [holdingsSnapshot.chainReceipt, ...marketRes.receipts],
      traceSteps,
    };
  }

  const receiptById = new Map<string, DataReceipt>();
  receiptById.set(holdingsSnapshot.chainReceipt.id, holdingsSnapshot.chainReceipt);
  for (const receipt of marketRes.receipts) {
    receiptById.set(receipt.id, receipt);
  }

  const assetReceiptIds = new Map<string, string[]>();
  for (const receipt of marketRes.receipts) {
    const params = receipt.params;
    const targetMint =
      typeof params['tokenAddress'] === 'string'
        ? params['tokenAddress']
        : typeof params['address'] === 'string'
          ? params['address']
          : null;
    if (targetMint) {
      const existing = assetReceiptIds.get(targetMint) ?? [];
      existing.push(receipt.id);
      assetReceiptIds.set(targetMint, existing);
    } else if (receipt.endpoint === 'onchain.simple.networks.tokenPrice.getAddresses') {
      for (const mint of feedMints) {
        const existing = assetReceiptIds.get(mint) ?? [];
        existing.push(receipt.id);
        assetReceiptIds.set(mint, existing);
      }
    }
  }

  const missingDevnetFeeds: string[] = [];
  const assetInputs: TreasuryAssetInput[] = holdingsSnapshot.holdings.map((holding) => {
    const snap = marketRes.data[holding.feedMint];
    const priceUsd = snap?.price?.priceUsd ?? 0;

    if (mode === 'devnet' && priceUsd <= 0) {
      missingDevnetFeeds.push(`${holding.symbol} (${holding.feedMint})`);
    }

    const topPool = snap?.pools?.deepestValidPool ?? null;
    const poolLiquidityUsd = holding.isStablecoin ? 0 : (topPool?.reserveInUsd ?? 0);
    const poolVolume24hUsd = holding.isStablecoin ? 0 : (topPool?.volume24hUsd ?? 0);
    const medianDailyVolume7dUsd = holding.isStablecoin
      ? undefined
      : (snap?.ohlcvVolatility?.medianDailyVolume7dUsd ?? undefined);

    const spotPriceReceiptId = snap?.spotPriceReceiptId ?? undefined;
    const poolReceiptId = snap?.poolReceiptId ?? undefined;
    const spotReceipt = spotPriceReceiptId ? receiptById.get(spotPriceReceiptId) : undefined;
    const poolReceipt = poolReceiptId ? receiptById.get(poolReceiptId) : undefined;

    return {
      mint: holding.onchainMint,
      symbol:
        holding.mappedFromDevnet || holding.symbol.includes('..') === false
          ? holding.symbol
          : snap?.tokenInfo?.symbol || holding.symbol,
      name: snap?.tokenInfo?.name || holding.name,
      decimals: holding.decimals,
      balance: holding.balance,
      priceUsd,
      isStablecoin: holding.isStablecoin,
      poolLiquidityUsd,
      poolVolume24hUsd,
      medianDailyVolume7dUsd,
      poolPriceUsd: holding.isStablecoin ? undefined : (topPool?.tokenPriceUsd ?? undefined),
      poolAddress: topPool?.poolAddress,
      dexId: topPool?.dexId,
      realizedVolatility7dPct: snap?.ohlcvVolatility?.realizedVolatility7dPct ?? undefined,
      gtScore: snap?.tokenInfo?.gtScore ?? undefined,
      mintAuthorityActive: snap?.tokenInfo?.mintAuthorityActive ?? undefined,
      top10HolderPercent: snap?.tokenInfo?.top10HolderPercent ?? undefined,
      spotPriceReceiptId,
      poolReceiptId,
      tokenInfoReceiptId: snap?.tokenInfoReceiptId ?? undefined,
      ohlcvReceiptId: snap?.ohlcvReceiptId ?? undefined,
      chainReceiptId: holdingsSnapshot.chainReceipt.id,
      spotPriceTimestampUtc: spotReceipt?.fetchedAtUtc,
      poolTimestampUtc: poolReceipt?.fetchedAtUtc,
      receiptIds: [
        holdingsSnapshot.chainReceipt.id,
        ...(assetReceiptIds.get(holding.feedMint) ?? []),
      ],
    };
  });

  if (missingDevnetFeeds.length > 0) {
    const reason = `CoinGecko failed to resolve live price(s) for mapped Devnet feed(s): ${missingDevnetFeeds.join(', ')}`;
    traceSteps.push({
      step: 'CoinGecko Pools',
      status: 'UNAVAILABLE',
      detail: reason,
      durationMs: Date.now() - tCgStart,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'UNAVAILABLE',
      mode,
      endpoint: 'onchain.simple.networks.tokenPrice.getAddresses',
      reason,
      retryAfterMs: 15_000,
      receipts: [holdingsSnapshot.chainReceipt, ...marketRes.receipts],
      traceSteps,
    };
  }

  const allReceipts: DataReceipt[] = [holdingsSnapshot.chainReceipt, ...marketRes.receipts];

  traceSteps.push({
    step: 'CoinGecko Pools',
    status: 'OK',
    detail: `Fetched live prices, DEX pools, and ${marketRes.receipts.length} CoinGecko SHA-256 DataReceipt(s).`,
    durationMs: Date.now() - tCgStart,
    timestampUtc: new Date().toISOString(),
  });

  // Step 3: Deterministic Math Engine
  const tMathStart = Date.now();
  const valuation = valuatePortfolio(assetInputs, config.policy);
  const policyEvaluation = evaluatePolicy(valuation, monthlyBurnUsd, config.policy);
  const trancheSummary = buildTranchePlanSummary(policyEvaluation.trimAllocations, config.policy);
  const brief = generateTreasuryBrief({
    mode,
    valuation,
    policyEvaluation,
    trancheSummary,
    receipts: allReceipts,
  });

  traceSteps.push({
    step: 'Math Engine',
    status: policyEvaluation.overallStatus === 'COMPLIANT' ? 'OK' : 'WARN',
    detail: `Status=${policyEvaluation.overallStatus}; Paper=$${valuation.paperTotalUsd.toFixed(2)}, Realizable=$${valuation.realizableTotalUsd.toFixed(2)}, Haircut=$${valuation.liquidityHaircutUsd.toFixed(2)}.`,
    durationMs: Date.now() - tMathStart,
    timestampUtc: new Date().toISOString(),
  });

  const result: TreasuryEvaluationResult = {
    evaluatedAtUtc: new Date().toISOString(),
    mode,
    multisigPda: holdingsSnapshot.multisigPda ?? undefined,
    vaultPda: holdingsSnapshot.vaultPda,
    policy: config.policy,
    valuation,
    policyEvaluation,
    trancheSummary,
    brief,
    receipts: allReceipts,
  };

  // Step 4: Unsigned Proposal Preview in Mainnet Read Mode
  let unsignedProposalPreview: UnsignedProposalPreview | null = null;
  if (mode === 'mainnet') {
    const candidatePlan = trancheSummary.plans.find((p) => !p.blocked && p.tranches.length > 0);
    if (candidatePlan) {
      const firstTranche = candidatePlan.tranches[0];
      const matchingHolding = holdingsSnapshot.holdings.find(
        (h) => h.onchainMint === candidatePlan.mint,
      );
      if (firstTranche && matchingHolding) {
        const tPreviewStart = Date.now();
        const bundleSha = buildReceiptBundleHash(allReceipts);
        const settlementPubkey = new PublicKey(
          holdingsSnapshot.vaultPda, // Preview placeholder destination in read-only mode
        );
        try {
          unsignedProposalPreview = await withSolanaRpcErrorHandling(
            mode,
            'buildUnsignedProposalPreview',
            () =>
              buildUnsignedProposalPreview({
                connection,
                multisigPda: holdingsSnapshot.multisigPda,
                vaultPda: new PublicKey(holdingsSnapshot.vaultPda),
                settlementPubkey,
                assetSymbol: candidatePlan.symbol,
                onchainMint: new PublicKey(matchingHolding.onchainMint),
                decimals: matchingHolding.decimals,
                tokenAmount: firstTranche.tokenAmount,
                isNativeSol: matchingHolding.isNativeSol,
                tokenProgramId: new PublicKey(matchingHolding.tokenProgramId),
                trancheNumber: firstTranche.trancheNumber,
                totalTranches: firstTranche.totalTranches,
                receiptBundleSha256: bundleSha,
              }),
          );
          traceSteps.push({
            step: 'Squads Action',
            status: 'OK',
            detail: `Built read-only unsigned Tranche 1/${firstTranche.totalTranches} preview for ${candidatePlan.symbol} (${unsignedProposalPreview.memoTag}).`,
            durationMs: Date.now() - tPreviewStart,
            timestampUtc: new Date().toISOString(),
          });
        } catch (err) {
          if (err instanceof SolanaRpcUnavailableError) {
            traceSteps.push({
              step: 'Squads Action',
              status: 'UNAVAILABLE',
              detail: err.message,
              durationMs: Date.now() - tPreviewStart,
              timestampUtc: new Date().toISOString(),
            });
            return {
              status: 'UNAVAILABLE',
              mode,
              endpoint: err.endpoint,
              reason: err.message,
              retryAfterMs: err.retryAfterMs,
              receipts: allReceipts,
              traceSteps,
            };
          }
          throw err;
        }
      }
    }
  }

  return {
    status: 'OK',
    result,
    holdingsSnapshot,
    marketSnapshots: marketRes.data,
    unsignedProposalPreview,
    traceSteps,
  };
}

export interface ProposeRebalanceOptions {
  mode?: 'devnet';
  assetSymbol?: string;
  dryRun?: boolean;
  monthlyBurnUsd?: number;
  skipCooldown?: boolean;
}

/**
 * Evaluates the Devnet Squads v4 treasury and, if breached and unblocked,
 * submits a real Tranche 1 rebalance proposal as the Initiate-only AI agent.
 */
export async function proposeRebalanceIfBreached(
  options: ProposeRebalanceOptions = {},
): Promise<ProposeRebalanceOutcome> {
  const evaluationOutcome = await evaluateTreasury({
    mode: 'devnet',
    monthlyBurnUsd: options.monthlyBurnUsd,
  });

  if (evaluationOutcome.status !== 'OK') {
    return {
      status: 'UNAVAILABLE',
      endpoint: evaluationOutcome.endpoint,
      reason: evaluationOutcome.reason,
      retryAfterMs: evaluationOutcome.retryAfterMs,
      receipts: evaluationOutcome.receipts,
      traceSteps: evaluationOutcome.traceSteps,
    };
  }

  const { result: evaluation, holdingsSnapshot, traceSteps } = evaluationOutcome;

  if (evaluation.policyEvaluation.overallStatus === 'COMPLIANT') {
    traceSteps.push({
      step: 'Squads Action',
      status: 'SKIPPED',
      detail: 'Treasury is COMPLIANT; no rebalance proposal required.',
      durationMs: 0,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'SKIPPED',
      reason: 'COMPLIANT',
      evaluation,
      selectedPlan: null,
      traceSteps,
    };
  }

  const executablePlans = evaluation.trancheSummary.plans.filter(
    (p) => !p.blocked && p.tranches.length > 0,
  );

  const requestedPlan = options.assetSymbol
    ? evaluation.trancheSummary.plans.find(
        (p) => p.symbol.toUpperCase() === options.assetSymbol!.trim().toUpperCase(),
      )
    : undefined;

  if (requestedPlan && requestedPlan.blocked) {
    const reason =
      requestedPlan.blockReason === 'EXIT_RISK_BLOCKED'
        ? 'EXIT_RISK_BLOCKED'
        : requestedPlan.blockReason === 'EXIT_RISK_UNVERIFIED'
          ? 'EXIT_RISK_UNVERIFIED'
          : requestedPlan.blockReason === 'PRICE_DIVERGENCE_BLOCKED'
            ? 'PRICE_DIVERGENCE_BLOCKED'
            : 'ILLIQUID_EXIT_BLOCKED';
    traceSteps.push({
      step: 'Squads Action',
      status: 'SKIPPED',
      detail: `Requested asset ${requestedPlan.symbol} blocked (${reason}).`,
      durationMs: 0,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'SKIPPED',
      reason,
      evaluation,
      selectedPlan: requestedPlan,
      traceSteps,
    };
  }

  const selectedPlan =
    (requestedPlan && !requestedPlan.blocked ? requestedPlan : undefined) ??
    executablePlans.slice().sort((a, b) => b.slippageSavedUsd - a.slippageSavedUsd)[0] ??
    null;

  if (!selectedPlan) {
    const blockedPlan = evaluation.trancheSummary.plans.find((p) => p.blocked) ?? null;
    const reason =
      blockedPlan?.blockReason === 'EXIT_RISK_BLOCKED'
        ? 'EXIT_RISK_BLOCKED'
        : blockedPlan?.blockReason === 'EXIT_RISK_UNVERIFIED'
          ? 'EXIT_RISK_UNVERIFIED'
          : blockedPlan?.blockReason === 'PRICE_DIVERGENCE_BLOCKED'
            ? 'PRICE_DIVERGENCE_BLOCKED'
            : blockedPlan !== null || evaluation.policyEvaluation.hasBlockedExit
              ? 'ILLIQUID_EXIT_BLOCKED'
              : 'NO_TRANCHE_NEEDED';
    traceSteps.push({
      step: 'Squads Action',
      status: 'SKIPPED',
      detail: `No executable tranche plan available (${reason}).`,
      durationMs: 0,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'SKIPPED',
      reason,
      evaluation,
      selectedPlan: blockedPlan,
      traceSteps,
    };
  }

  const firstTranche = selectedPlan.tranches[0];
  const matchingHolding: VaultHolding | undefined = holdingsSnapshot.holdings.find(
    (h) => h.onchainMint === selectedPlan.mint,
  );

  if (!firstTranche || !matchingHolding) {
    return {
      status: 'SKIPPED',
      reason: 'NO_TRANCHE_NEEDED',
      evaluation,
      selectedPlan,
      traceSteps,
    };
  }

  const bundleSha = evaluation.brief.receiptBundleSha256;
  const memoTag = formatMemoTag(
    firstTranche.trancheNumber,
    firstTranche.totalTranches,
    bundleSha,
  );

  if (options.dryRun) {
    traceSteps.push({
      step: 'Squads Action',
      status: 'SKIPPED',
      detail: `DRY_RUN: Would propose Tranche 1/${firstTranche.totalTranches} for ${selectedPlan.symbol} (${firstTranche.tokenAmount.toFixed(4)} tokens, ${memoTag}).`,
      durationMs: 0,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'SKIPPED',
      reason: 'DRY_RUN',
      evaluation,
      selectedPlan,
      memoTag,
      traceSteps,
    };
  }

  const multisigAddr = evaluation.multisigPda;
  const settlementAddr = process.env['DEVNET_SETTLEMENT_PUBKEY']?.trim();
  if (!multisigAddr || !settlementAddr) {
    throw new SolanaConfigError(
      'Missing SQUADS_DEVNET_MULTISIG_PDA or DEVNET_SETTLEMENT_PUBKEY in environment. Run npm run setup:devnet first.',
      'MISSING_DEVNET_CONFIG',
    );
  }

  const tSquadsStart = Date.now();
  const connection = createSolanaConnection('devnet', 'confirmed');
  const agentKeypair = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY');

  const proposal = await submitAgentRebalanceProposal({
    connection,
    multisigPda: parsePublicKey(multisigAddr, 'multisigPda'),
    agentKeypair,
    settlementPubkey: parsePublicKey(settlementAddr, 'settlementPubkey'),
    assetSymbol: selectedPlan.symbol,
    onchainMint: new PublicKey(matchingHolding.onchainMint),
    decimals: matchingHolding.decimals,
    tokenAmount: firstTranche.tokenAmount,
    isNativeSol: matchingHolding.isNativeSol,
    tokenProgramId: new PublicKey(matchingHolding.tokenProgramId),
    trancheNumber: firstTranche.trancheNumber,
    totalTranches: firstTranche.totalTranches,
    receiptBundleSha256: bundleSha,
    skipCooldown: options.skipCooldown,
  });

  if (proposal.skipped) {
    traceSteps.push({
      step: 'Squads Action',
      status: 'SKIPPED',
      detail: `Cooldown active: proposal #${proposal.existingTransactionIndex} (${proposal.existingProposalPda}) is already Active.`,
      durationMs: Date.now() - tSquadsStart,
      timestampUtc: new Date().toISOString(),
    });
    return {
      status: 'SKIPPED',
      reason: 'ACTIVE_PROPOSAL_EXISTS',
      evaluation,
      selectedPlan,
      existingTransactionIndex: proposal.existingTransactionIndex,
      existingProposalPda: proposal.existingProposalPda,
      memoTag: proposal.memoTag,
      traceSteps,
    };
  }

  traceSteps.push({
    step: 'Squads Action',
    status: 'OK',
    detail: `Submitted Devnet Squads v4 proposal #${proposal.transactionIndex} (${proposal.proposalPda}) with memo ${proposal.memoTag}.`,
    durationMs: Date.now() - tSquadsStart,
    timestampUtc: new Date().toISOString(),
  });

  return {
    status: 'PROPOSED',
    evaluation,
    selectedPlan,
    proposal,
    traceSteps,
  };
}
