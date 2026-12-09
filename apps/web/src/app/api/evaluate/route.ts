import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  SolanaConfigError,
  canonicalizeJson,
  evaluateTreasury,
  loadRuntimePolicyConfig,
  parsePublicKey,
  sha256Hex,
} from '@vaultguard/core';
import { evaluateApiCache } from '@/lib/apiCache';
import type { EvaluateApiResponse } from '@/lib/consoleTypes';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  ensureServerEnvLoaded,
  resolveAgentPermissionInfo,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const EvaluateRequestSchema = z.object({
  mode: z.enum(['devnet', 'mainnet']).default('devnet'),
  multisigPda: z.string().trim().optional(),
  monthlyBurnUsd: z.number().positive().finite().optional(),
  includeOhlcv: z.boolean().optional(),
  forceRefresh: z.boolean().optional(),
});

function buildUnavailableEvaluateResponse(params: {
  mode: 'devnet' | 'mainnet';
  cacheKey: string | null;
  endpoint: string;
  reason: string;
  retryAfterMs: number;
  receipts: EvaluateApiResponse['receipts'];
  traceSteps: EvaluateApiResponse['traceSteps'];
}): NextResponse<EvaluateApiResponse> {
  const { mode, cacheKey, endpoint, reason, retryAfterMs, receipts, traceSteps } = params;
  const lastGood = cacheKey ? evaluateApiCache.getLastGood(cacheKey) : null;
  const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));

  const body: EvaluateApiResponse = {
    status: 'UNAVAILABLE',
    mode,
    evaluatedAtUtc: new Date().toISOString(),
    stale: Boolean(lastGood),
    lastGoodAtUtc: lastGood?.savedAtUtc,
    retryAfterMs,
    endpoint,
    reason,
    result: lastGood?.value.result,
    holdings: lastGood?.value.holdings,
    devnetFeedMappings: lastGood?.value.devnetFeedMappings,
    poolNamesByMint: lastGood?.value.poolNamesByMint,
    agentPermission: lastGood?.value.agentPermission,
    unsignedProposalPreview: lastGood?.value.unsignedProposalPreview,
    traceSteps,
    receipts: receipts.length > 0 ? receipts : (lastGood?.value.receipts ?? []),
  };

  return NextResponse.json(body, {
    status: 503,
    headers: {
      'Retry-After': String(retryAfterSec),
    },
  });
}

export async function POST(request: Request): Promise<NextResponse<EvaluateApiResponse>> {
  let requestedMode: 'devnet' | 'mainnet' = 'devnet';
  let cacheKey: string | null = null;

  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'read:evaluate', 60, {
      mode: 'devnet',
      evaluatedAtUtc: new Date().toISOString(),
      traceSteps: [],
      receipts: [],
    });
    if (rateLimited) {
      return rateLimited as NextResponse<EvaluateApiResponse>;
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = EvaluateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          status: 'ERROR',
          mode: 'devnet',
          code: 'INVALID_REQUEST',
          evaluatedAtUtc: new Date().toISOString(),
          traceSteps: [],
          receipts: [],
          error: `Invalid request payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        },
        { status: 400 },
      );
    }

    const { mode, multisigPda, monthlyBurnUsd, includeOhlcv, forceRefresh } = parsed.data;
    requestedMode = mode;

    const resolvedPda =
      multisigPda && multisigPda.length > 0
        ? multisigPda
        : mode === 'devnet'
          ? (process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() ?? '')
          : '';

    if (!resolvedPda) {
      throw new SolanaConfigError(
        mode === 'devnet'
          ? 'Missing SQUADS_DEVNET_MULTISIG_PDA in environment. Run npm run setup:devnet first.'
          : 'Mainnet mode requires a Squads v4 Multisig PDA address.',
        'MISSING_MULTISIG_PDA',
      );
    }

    // Validate base58 early so invalid addresses always yield typed 400
    parsePublicKey(resolvedPda, 'multisigPda');

    const config = loadRuntimePolicyConfig(workspaceRoot);
    const resolvedBurn = monthlyBurnUsd ?? config.monthlyBurnUsd;
    const policyHash = sha256Hex(canonicalizeJson(config.policy)).slice(0, 12);
    cacheKey = `${mode}:${resolvedPda}:${resolvedBurn}:${String(includeOhlcv ?? true)}:${policyHash}`;

    const { value, cached } = await evaluateApiCache.getOrLoad(
      cacheKey,
      Boolean(forceRefresh),
      async (): Promise<EvaluateApiResponse> => {
        const outcome = await evaluateTreasury({
          mode,
          multisigPda: multisigPda && multisigPda.length > 0 ? multisigPda : undefined,
          monthlyBurnUsd: resolvedBurn,
          includeOhlcv: includeOhlcv ?? true,
        });

        if (outcome.status !== 'OK') {
          return {
            status: 'UNAVAILABLE',
            mode: outcome.mode,
            evaluatedAtUtc: new Date().toISOString(),
            endpoint: outcome.endpoint,
            reason: outcome.reason,
            retryAfterMs: outcome.retryAfterMs,
            receipts: outcome.receipts,
            traceSteps: outcome.traceSteps,
          };
        }

        const poolNamesByMint: Record<string, string> = {};
        for (const holding of outcome.holdingsSnapshot.holdings) {
          const snap = outcome.marketSnapshots[holding.feedMint];
          const poolName = snap?.pools?.deepestValidPool?.name;
          if (poolName) {
            poolNamesByMint[holding.onchainMint] = poolName;
          }
        }

        const agentPermission = resolveAgentPermissionInfo(mode, outcome.holdingsSnapshot);

        return {
          status: 'OK',
          mode,
          evaluatedAtUtc: outcome.result.evaluatedAtUtc,
          stale: false,
          result: outcome.result,
          holdings: outcome.holdingsSnapshot.holdings,
          devnetFeedMappings: mode === 'devnet' ? config.devnetFeedMappings : [],
          poolNamesByMint,
          agentPermission,
          unsignedProposalPreview: outcome.unsignedProposalPreview,
          traceSteps: outcome.traceSteps,
          receipts: outcome.result.receipts,
        };
      },
    );

    if (value.status === 'UNAVAILABLE') {
      return buildUnavailableEvaluateResponse({
        mode,
        cacheKey,
        endpoint: value.endpoint ?? 'upstream',
        reason: sanitizeServerErrorMessage(new Error(value.reason ?? 'Upstream data unavailable.')).message,
        retryAfterMs: value.retryAfterMs ?? 15_000,
        receipts: value.receipts,
        traceSteps: value.traceSteps,
      });
    }

    return NextResponse.json({
      ...value,
      cached,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    if (safeErr.statusCode === 503) {
      return buildUnavailableEvaluateResponse({
        mode: requestedMode,
        cacheKey,
        endpoint: safeErr.endpoint ?? `solana.rpc.${requestedMode}`,
        reason: safeErr.message,
        retryAfterMs: safeErr.retryAfterMs ?? 15_000,
        receipts: [],
        traceSteps: [],
      });
    }

    return NextResponse.json(
      {
        status: 'ERROR',
        mode: requestedMode,
        code: safeErr.code ?? 'EVALUATE_ERROR',
        evaluatedAtUtc: new Date().toISOString(),
        traceSteps: [],
        receipts: [],
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
