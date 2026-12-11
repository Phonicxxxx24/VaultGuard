import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as multisig from '@sqds/multisig';
import {
  DEFAULT_POLICY_CONFIG,
  SQUADS_DEVNET_APP_URL,
  createRunStore,
  createSolanaConnection,
  evaluateTreasury,
  fetchSolanaPoolOhlcvVolatility,
  fetchSolanaTokenInfo,
  fetchSolanaTokenPrices,
  fetchSolanaTokenTopPools,
  fetchSquadsMultisigAccount,
  listSquadsProposals,
  parsePublicKey,
  parseSecretKeyFromEnv,
  proposeRebalanceIfBreached,
  proveInitiateOnlyGuardrail,
  sanitizeRpcErrorText,
  simulateTranchesForAmount,
  type DataReceipt,
} from '@vaultguard/core';
import { z } from 'zod';
import { receiptStore } from './receiptStore';

export interface McpServerContext {
  isRemoteTransport: boolean;
  hasValidBearerToken: boolean;
  webBaseUrl?: string;
  fetchFn?: typeof globalThis.fetch;
}

export const COINGECKO_ATTRIBUTION = {
  provider: 'CoinGecko API',
  text: 'Market & onchain data powered by CoinGecko API',
  url: 'https://www.coingecko.com/en/api',
} as const;

const WEB_RUNS_FETCH_TIMEOUT_MS = 5_000;

type DaemonRunsReadResult =
  | {
      ok: true;
      runs: Array<Record<string, unknown>>;
      totalCount: number;
      source: 'web_api' | 'run_store';
    }
  | {
      ok: false;
      reason: string;
    };

async function readDaemonRuns(
  limit: number,
  options?: {
    webBaseUrl?: string;
    fetchFn?: typeof globalThis.fetch;
    timeoutMs?: number;
  },
): Promise<DaemonRunsReadResult> {
  const rawBaseUrl = (options?.webBaseUrl ?? process.env['WEB_BASE_URL'] ?? '').trim();
  if (!rawBaseUrl) {
    const store = createRunStore();
    const res = store.readRuns(limit);
    return {
      ok: true,
      runs: res.runs,
      totalCount: res.totalCount,
      source: 'run_store',
    };
  }

  let runsUrl: string;
  try {
    const parsed = new URL(rawBaseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        reason: `Invalid WEB_BASE_URL protocol "${parsed.protocol}" (expected http or https).`,
      };
    }
    const basePath = parsed.pathname.replace(/\/+$/, '');
    runsUrl = `${parsed.origin}${basePath}/api/runs?limit=${limit}`;
  } catch {
    return {
      ok: false,
      reason: 'Invalid WEB_BASE_URL format.',
    };
  }

  const fetchImpl = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? WEB_RUNS_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const response = await Promise.race([
      fetchImpl(runsUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Request to /api/runs timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);

    if (!response.ok) {
      return {
        ok: false,
        reason: `Web /api/runs returned HTTP ${response.status}.`,
      };
    }

    const body = (await response.json()) as {
      status?: unknown;
      runs?: unknown;
      totalCount?: unknown;
      error?: unknown;
    };

    if (!body || body.status !== 'OK' || !Array.isArray(body.runs)) {
      const errDetail =
        typeof body?.error === 'string' && body.error.trim().length > 0
          ? body.error.trim()
          : 'Unexpected response payload from Web /api/runs.';
      return {
        ok: false,
        reason: sanitizeRpcErrorText(errDetail),
      };
    }

    const runs = body.runs.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
    );
    const totalCount =
      typeof body.totalCount === 'number' && Number.isFinite(body.totalCount)
        ? body.totalCount
        : runs.length;

    return {
      ok: true,
      runs,
      totalCount,
      source: 'web_api',
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: sanitizeRpcErrorText(rawMsg),
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function makeToolSuccess(summaryText: string, payload: Record<string, unknown>) {
  const fullPayload = {
    ...payload,
    attribution: COINGECKO_ATTRIBUTION,
  };
  return {
    content: [
      {
        type: 'text' as const,
        text: `${summaryText}\n\n${COINGECKO_ATTRIBUTION.text} (${COINGECKO_ATTRIBUTION.url})`,
      },
      {
        type: 'text' as const,
        text: JSON.stringify(fullPayload, null, 2),
      },
    ],
    structuredContent: fullPayload,
  };
}

function makeToolError(message: string, payload: Record<string, unknown> = {}) {
  const safeMessage = sanitizeRpcErrorText(message);
  const fullPayload = {
    error: safeMessage,
    receipts: [] as DataReceipt[],
    ...payload,
    attribution: COINGECKO_ATTRIBUTION,
  };
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `${safeMessage}\n\n${COINGECKO_ATTRIBUTION.text} (${COINGECKO_ATTRIBUTION.url})`,
      },
      {
        type: 'text' as const,
        text: JSON.stringify(fullPayload, null, 2),
      },
    ],
    structuredContent: fullPayload,
  };
}

export function createVaultGuardMcpServer(
  context: McpServerContext = { isRemoteTransport: false, hasValidBearerToken: false },
): McpServer {
  const server = new McpServer({
    name: 'vaultguard-squads-agent',
    version: '0.1.0',
  });

  // Resource template: receipt://{id} backed by bounded in-memory store
  server.registerResource(
    'data-receipt',
    new ResourceTemplate('receipt://{id}', {
      list: async () => ({
        resources: receiptStore.list().map((entry) => ({
          uri: `receipt://${entry.receipt.id}`,
          name: entry.receipt.id,
          description: `${entry.receipt.endpoint} (${entry.receipt.fetchedAtUtc}) — ${entry.receipt.summaryValue}`,
          mimeType: 'application/json',
        })),
      }),
    }),
    {
      title: 'CoinGecko DataReceipt Provenance Evidence',
      description:
        'Provides exact canonical JSON and SHA-256 verification evidence for any cited VaultGuard DataReceipt ID.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const rawId = variables['id'];
      const receiptId = Array.isArray(rawId) ? (rawId[0] ?? '') : (rawId ?? '');
      const record = receiptStore.get(receiptId);
      if (!record) {
        throw new Error(
          `DataReceipt "${receiptId}" not found in receipt store (run an evaluation or simulation first).`,
        );
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                receipt: record.receipt,
                canonicalJson: record.canonicalJson,
                sha256: record.receipt.sha256,
                storedAtUtc: record.storedAtUtc,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 1. evaluate_treasury_policy (read-only)
  server.registerTool(
    'evaluate_treasury_policy',
    {
      title: 'Evaluate Squads v4 Treasury Policy',
      description:
        'Read-only evaluation of Squads v4 Vault 0 balances (Devnet sandbox or Mainnet read-only) using live CoinGecko Analyst prices, DEX pool depth, token security checks (EXIT_RISK), and spot/pool divergence (PRICE_DIVERGENCE). Always cite exact receipt.id values (inspectable via receipt://{id}) when reporting figures.',
      inputSchema: {
        mode: z.enum(['devnet', 'mainnet']).default('devnet'),
        multisigPda: z.string().optional(),
        monthlyBurnUsd: z.number().positive().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mode, multisigPda, monthlyBurnUsd }) => {
      try {
        const outcome = await evaluateTreasury({
          mode,
          multisigPda,
          monthlyBurnUsd,
        });

        if (outcome.status !== 'OK') {
          receiptStore.saveMany(outcome.receipts);
          return makeToolError(`Market/vault data unavailable: ${outcome.reason}`, {
            status: 'UNAVAILABLE',
            endpoint: outcome.endpoint,
            receipts: outcome.receipts,
            traceSteps: outcome.traceSteps,
          });
        }

        receiptStore.saveMany(outcome.result.receipts);

        return makeToolSuccess(outcome.result.brief.summary, {
          status: 'OK',
          evaluation: outcome.result,
          unsignedProposalPreview: outcome.unsignedProposalPreview,
          traceSteps: outcome.traceSteps,
          receipts: outcome.result.receipts,
        });
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // 2. simulate_liquidity_tranches (read-only)
  server.registerTool(
    'simulate_liquidity_tranches',
    {
      title: 'Simulate Liquidity-Safe Exit Tranches',
      description:
        'Read-only simulation fetching live CoinGecko Solana token price, deepest DEX pool depth, and 7-day OHLCV median volume for a mint, computing naive single-shot AMM impact vs. slippage-capped execution tranches. Always cite exact receipt.id values (inspectable via receipt://{id}) when reporting results.',
      inputSchema: {
        tokenMint: z.string().min(1),
        sellUsd: z.number().positive(),
        maxImpactPct: z.number().gt(0).lt(100).optional(),
        maxDailyVolSharePct: z.number().gt(0).lte(100).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tokenMint, sellUsd, maxImpactPct, maxDailyVolSharePct }) => {
      try {
        const cleanMint = tokenMint.trim();
        const [priceRes, poolsRes, infoRes] = await Promise.all([
          fetchSolanaTokenPrices([cleanMint]),
          fetchSolanaTokenTopPools(cleanMint),
          fetchSolanaTokenInfo(cleanMint),
        ]);

        const receipts: DataReceipt[] = [
          ...priceRes.receipts,
          ...poolsRes.receipts,
          ...infoRes.receipts,
        ];

        if (priceRes.status !== 'OK') {
          receiptStore.saveMany(receipts);
          return makeToolError(`Token price unavailable: ${priceRes.reason}`, {
            status: 'UNAVAILABLE',
            endpoint: priceRes.endpoint,
            receipts,
          });
        }

        const pricePoint = priceRes.data[cleanMint];
        if (!pricePoint) {
          receiptStore.saveMany(receipts);
          return makeToolError(`No live USD price resolved for Solana mint ${cleanMint}.`, {
            status: 'UNAVAILABLE',
            receipts,
          });
        }

        if (poolsRes.status !== 'OK') {
          receiptStore.saveMany(receipts);
          return makeToolError(`Solana DEX pool depth unavailable: ${poolsRes.reason}`, {
            status: 'UNAVAILABLE',
            endpoint: poolsRes.endpoint,
            receipts,
          });
        }

        const deepestPool = poolsRes.data.deepestValidPool;
        let medianDailyVolume7dUsd: number | undefined;
        if (deepestPool?.poolAddress) {
          const ohlcvRes = await fetchSolanaPoolOhlcvVolatility(deepestPool.poolAddress, 'day');
          receipts.push(...ohlcvRes.receipts);
          if (ohlcvRes.status === 'OK' && ohlcvRes.data.medianDailyVolume7dUsd !== null) {
            medianDailyVolume7dUsd = ohlcvRes.data.medianDailyVolume7dUsd;
          }
        }

        receiptStore.saveMany(receipts);

        const tokenInfo = infoRes.status === 'OK' ? infoRes.data : null;
        const symbol = tokenInfo?.symbol ?? `${cleanMint.slice(0, 4)}..${cleanMint.slice(-4)}`;

        const customPolicy = {
          ...DEFAULT_POLICY_CONFIG,
          maxImpactPerTranche:
            maxImpactPct !== undefined
              ? maxImpactPct / 100
              : DEFAULT_POLICY_CONFIG.maxImpactPerTranche,
          maxDailyVolumeShare:
            maxDailyVolSharePct !== undefined
              ? maxDailyVolSharePct / 100
              : DEFAULT_POLICY_CONFIG.maxDailyVolumeShare,
        };

        const plan = simulateTranchesForAmount(
          {
            mint: cleanMint,
            symbol,
            priceUsd: pricePoint.priceUsd,
            sellUsd,
            poolLiquidityUsd: deepestPool?.reserveInUsd ?? 0,
            poolVolume24hUsd: deepestPool?.volume24hUsd ?? 0,
            medianDailyVolume7dUsd,
          },
          customPolicy,
        );

        const citedIds = receipts.map((r) => r.id).join(', ');
        const summaryText = plan.blocked
          ? `Simulation for ${symbol} ($${sellUsd.toFixed(2)}): BLOCKED (${plan.blockReason ?? 'ILLIQUID_EXIT_BLOCKED'}), pool liquidity $${plan.poolLiquidityUsd.toFixed(2)}. Receipts: ${citedIds}.`
          : `Simulation for ${symbol} ($${sellUsd.toFixed(2)} via ${deepestPool?.name ?? 'top pool'}, volumeBasis=${plan.volumeBasis}): split into ${plan.trancheCount} tranche(s) with max impact ${plan.maxTrancheImpactPct.toFixed(2)}% (vs. naive ${plan.naiveImpactPct.toFixed(2)}%), saving $${plan.slippageSavedUsd.toFixed(2)}. Receipts: ${citedIds}.`;

        return makeToolSuccess(summaryText, {
          status: 'OK',
          tokenMint: cleanMint,
          symbol,
          priceUsd: pricePoint.priceUsd,
          deepestPool,
          tokenInfo,
          policyUsed: customPolicy,
          plan,
          receipts,
        });
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // 3. draft_squads_rebalance_proposal (state-changing, Devnet-only)
  server.registerTool(
    'draft_squads_rebalance_proposal',
    {
      title: 'Draft Devnet Squads v4 Rebalance Proposal',
      description:
        'Devnet-only write action: evaluates the Devnet Squads v4 treasury and, on policy breach (unless dryRun=true, blocked by EXIT_RISK/PRICE_DIVERGENCE/liquidity guardrails, or in cooldown), submits a Tranche 1 VaultTransaction + Proposal using the Initiate-only agent keypair with embedded SHA-256 Memo proof. Cite returned receipt.id values.',
      inputSchema: {
        assetSymbol: z.string().min(1),
        dryRun: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ assetSymbol, dryRun }) => {
      try {
        const activeMode = process.env['SOLANA_ACTIVE_MODE']?.trim().toLowerCase();
        if (activeMode === 'mainnet') {
          return makeToolError(
            'draft_squads_rebalance_proposal is strictly Devnet-only and refuses execution when SOLANA_ACTIVE_MODE=mainnet.',
          );
        }

        const forcedDryRun = context.isRemoteTransport && !context.hasValidBearerToken;
        const effectiveDryRun = context.isRemoteTransport
          ? context.hasValidBearerToken
            ? (dryRun ?? true)
            : true
          : (dryRun ?? false);

        const outcome = await proposeRebalanceIfBreached({
          mode: 'devnet',
          assetSymbol,
          dryRun: effectiveDryRun,
        });

        if (outcome.status === 'UNAVAILABLE') {
          receiptStore.saveMany(outcome.receipts);
          return makeToolError(`Market/vault data unavailable: ${outcome.reason}`, {
            status: 'UNAVAILABLE',
            endpoint: outcome.endpoint,
            receipts: outcome.receipts,
            traceSteps: outcome.traceSteps,
          });
        }

        receiptStore.saveMany(outcome.evaluation.receipts);

        if (outcome.status === 'SKIPPED') {
          return makeToolSuccess(
            `Draft skipped (${outcome.reason}) for ${assetSymbol}.${forcedDryRun ? ' [Remote transport without valid bearer token forced dryRun=true]' : ''}${outcome.existingProposalPda ? ` Existing Active proposal #${String(outcome.existingTransactionIndex)}: ${outcome.existingProposalPda}` : ''}`,
            {
              status: 'SKIPPED',
              reason: outcome.reason,
              dryRun: effectiveDryRun,
              forcedDryRun,
              existingTransactionIndex: outcome.existingTransactionIndex ?? null,
              existingProposalPda: outcome.existingProposalPda ?? null,
              memoTag: outcome.memoTag ?? null,
              selectedPlan: outcome.selectedPlan,
              evaluation: outcome.evaluation,
              traceSteps: outcome.traceSteps,
              receipts: outcome.evaluation.receipts,
            },
          );
        }

        return makeToolSuccess(
          `Submitted Devnet Squads v4 proposal #${outcome.proposal.transactionIndex} (${outcome.proposal.proposalPda}) for ${outcome.selectedPlan.symbol} with memo ${outcome.proposal.memoTag}.`,
          {
            status: 'PROPOSED',
            proposal: outcome.proposal,
            selectedPlan: outcome.selectedPlan,
            evaluation: outcome.evaluation,
            traceSteps: outcome.traceSteps,
            receipts: outcome.evaluation.receipts,
          },
        );
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // 4. verify_agent_guardrail (submits rejected tx test on Devnet, or dryRun check on remote)
  server.registerTool(
    'verify_agent_guardrail',
    {
      title: 'Verify Onchain Initiate-Only Guardrail',
      description:
        'Devnet onchain security verification: deliberately attempts proposalApprove as the Initiate-only agent (mask 1) and confirms Solana Squads v4 rejects it with Unauthorized (6004). Remote HTTP transport defaults/forces dryRun unless a valid bearer token is provided.',
      inputSchema: {
        transactionIndex: z.number().int().positive(),
        dryRun: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ transactionIndex, dryRun }) => {
      try {
        const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
        if (!multisigAddr) {
          return makeToolError(
            'Missing SQUADS_DEVNET_MULTISIG_PDA in environment. Run npm run setup:devnet first.',
          );
        }

        const forcedDryRun = context.isRemoteTransport && !context.hasValidBearerToken;
        const effectiveDryRun = context.isRemoteTransport
          ? context.hasValidBearerToken
            ? (dryRun ?? true)
            : true
          : (dryRun ?? false);

        const connection = createSolanaConnection('devnet', 'confirmed');
        const multisigPda = parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA');
        const agentKeypair = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY');

        if (effectiveDryRun) {
          const msInfo = await fetchSquadsMultisigAccount(connection, multisigPda, 'devnet');
          const member = msInfo.members.find((m) => m.key.equals(agentKeypair.publicKey));
          const [proposalPda] = multisig.getProposalPda({
            multisigPda,
            transactionIndex: BigInt(transactionIndex),
          });
          const hasInitiate = member
            ? multisig.types.Permissions.has(member.permissions, multisig.types.Permission.Initiate)
            : false;
          const hasVote = member
            ? multisig.types.Permissions.has(member.permissions, multisig.types.Permission.Vote)
            : false;
          const hasExecute = member
            ? multisig.types.Permissions.has(member.permissions, multisig.types.Permission.Execute)
            : false;

          return makeToolSuccess(
            `DRY_RUN guardrail inspection for proposal #${transactionIndex}: agent ${agentKeypair.publicKey.toBase58()} has permissionsMask=${String(member?.permissions.mask ?? null)} (Initiate=${String(hasInitiate)}, Vote=${String(hasVote)}, Execute=${String(hasExecute)}).${forcedDryRun ? ' [Remote transport without valid bearer token forced dryRun=true]' : ''}`,
            {
              status: 'DRY_RUN',
              dryRun: true,
              forcedDryRun,
              guardrailInspection: {
                multisigPda: multisigPda.toBase58(),
                proposalPda: proposalPda.toBase58(),
                transactionIndex,
                agentPubkey: agentKeypair.publicKey.toBase58(),
                permissionsMask: member?.permissions.mask ?? null,
                hasInitiate,
                hasVote,
                hasExecute,
              },
              receipts: [] as DataReceipt[],
            },
          );
        }

        const proof = await proveInitiateOnlyGuardrail({
          connection,
          multisigPda,
          transactionIndex: BigInt(transactionIndex),
          agentKeypair,
        });

        return makeToolSuccess(
          `Guardrail verified onchain for proposal #${transactionIndex}: agent ${proof.agentPubkey} (mask=${proof.permissionsMask}) rejected with ${proof.errorName} (${String(proof.errorCode)}).`,
          {
            status: 'OK',
            dryRun: false,
            guardrailProof: proof,
            receipts: [] as DataReceipt[],
          },
        );
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // 5. list_squads_proposals (read-only)
  server.registerTool(
    'list_squads_proposals',
    {
      title: 'List Squads v4 Multisig Proposals',
      description:
        'Read-only listing of live onchain Squads v4 proposals, approval counts, statuses, embedded VG|...|RECEIPT:<sha256_16> Memo proofs, and Solana Explorer + backup.app.squads.so links.',
      inputSchema: {
        mode: z.enum(['devnet', 'mainnet']).default('devnet'),
        multisigPda: z.string().optional(),
        limit: z.number().int().positive().max(50).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mode, multisigPda, limit }) => {
      try {
        const targetAddr =
          multisigPda?.trim() ||
          (mode === 'devnet' ? process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() : undefined);

        if (!targetAddr) {
          return makeToolError(
            mode === 'devnet'
              ? 'Missing SQUADS_DEVNET_MULTISIG_PDA in environment.'
              : 'Mainnet mode requires multisigPda.',
          );
        }

        const connection = createSolanaConnection(mode, 'confirmed');
        const pda = parsePublicKey(targetAddr, 'multisigPda');
        const proposals = await listSquadsProposals(connection, pda, mode, limit ?? 10);

        return makeToolSuccess(
          `Found ${proposals.length} Squads v4 proposal(s) for ${targetAddr} on ${mode}. Inspect at ${SQUADS_DEVNET_APP_URL}.`,
          {
            status: 'OK',
            mode,
            multisigPda: targetAddr,
            squadsBackupUrl: SQUADS_DEVNET_APP_URL,
            proposals,
            receipts: [] as DataReceipt[],
          },
        );
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // 6. get_agent_activity (read-only "what's new" feed)
  server.registerTool(
    'get_agent_activity',
    {
      title: 'Get Recent Agent Activity & State',
      description:
        'Read-only "what\'s new" operational summary returning recent autonomous daemon JSONL logs, latest Squads v4 proposals, and the latest treasury evaluation with cited CoinGecko DataReceipt IDs (inspectable via receipt://{id}).',
      inputSchema: {
        limit: z.number().int().positive().max(50).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit }) => {
      try {
        const effectiveLimit = limit ?? 10;
        const runsResult = await readDaemonRuns(effectiveLimit, {
          webBaseUrl: context?.webBaseUrl,
          fetchFn: context?.fetchFn,
        });
        if (!runsResult.ok) {
          return makeToolError(`Agent activity runs unavailable: ${runsResult.reason}`, {
            status: 'UNAVAILABLE',
            endpoint: 'web.api.runs',
            daemonRuns: [],
            totalDaemonRuns: 0,
            receipts: [] as DataReceipt[],
          });
        }
        const { runs, totalCount, source: runsSource } = runsResult;

        const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
        let proposals: Awaited<ReturnType<typeof listSquadsProposals>> = [];
        if (multisigAddr) {
          try {
            const connection = createSolanaConnection('devnet', 'confirmed');
            proposals = await listSquadsProposals(
              connection,
              parsePublicKey(multisigAddr, 'SQUADS_DEVNET_MULTISIG_PDA'),
              'devnet',
              effectiveLimit,
            );
          } catch {
            proposals = [];
          }
        }

        const evalOutcome = await evaluateTreasury({ mode: 'devnet' });
        if (evalOutcome.status !== 'OK') {
          receiptStore.saveMany(evalOutcome.receipts);
          return makeToolSuccess(
            `Agent activity: ${runs.length} recent daemon run(s) (${totalCount} total), ${proposals.length} Squads v4 proposal(s). Latest evaluation UNAVAILABLE (${evalOutcome.endpoint}: ${evalOutcome.reason}).`,
            {
              status: 'OK',
              runsSource,
              daemonRuns: runs,
              totalDaemonRuns: totalCount,
              proposals,
              latestEvaluation: null,
              evaluationUnavailable: {
                endpoint: evalOutcome.endpoint,
                reason: evalOutcome.reason,
              },
              receipts: evalOutcome.receipts,
            },
          );
        }

        const evalResult = evalOutcome.result;
        receiptStore.saveMany(evalResult.receipts);
        const citedIds = evalResult.brief.citedReceiptIds.join(', ');

        const summaryText = `Agent activity: ${runs.length} recent daemon run(s) (${totalCount} total), ${proposals.length} Squads v4 proposal(s), latest policy=${evalResult.policyEvaluation.overallStatus} (Paper $${evalResult.valuation.paperTotalUsd.toFixed(2)}, Realizable $${evalResult.valuation.realizableTotalUsd.toFixed(2)}, Haircut $${evalResult.valuation.liquidityHaircutUsd.toFixed(2)}). Receipts: ${citedIds}.`;

        return makeToolSuccess(summaryText, {
          status: 'OK',
          runsSource,
          daemonRuns: runs,
          totalDaemonRuns: totalCount,
          proposals,
          latestEvaluation: {
            evaluatedAtUtc: evalResult.evaluatedAtUtc,
            mode: evalResult.mode,
            multisigPda: evalResult.multisigPda ?? null,
            vaultPda: evalResult.vaultPda ?? null,
            overallStatus: evalResult.policyEvaluation.overallStatus,
            headline: evalResult.brief.headline,
            summary: evalResult.brief.summary,
            paperTotalUsd: evalResult.valuation.paperTotalUsd,
            realizableTotalUsd: evalResult.valuation.realizableTotalUsd,
            liquidityHaircutUsd: evalResult.valuation.liquidityHaircutUsd,
            stableRunwayMonths: evalResult.policyEvaluation.stableRunwayMonths,
            trancheSummary: evalResult.trancheSummary,
            citedReceiptIds: evalResult.brief.citedReceiptIds,
            receiptBundleSha256: evalResult.brief.receiptBundleSha256,
          },
          receipts: evalResult.receipts,
        });
      } catch (err) {
        return makeToolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  return server;
}
