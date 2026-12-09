import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  SQUADS_DEVNET_APP_URL,
  createRunStore,
  createSolanaConnection,
  formatCompactTelegramAlert,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  listSquadsProposals,
  parsePublicKey,
  proposeRebalanceIfBreached,
  sendTelegramAlert,
} from '@vaultguard/core';
import {
  invalidateDevnetApiCaches,
  proposalsApiCache,
  recordProposalTxSignatures,
} from '@/lib/apiCache';
import type { ConsoleProposalSummary, ProposeApiResponse } from '@/lib/consoleTypes';
import { authorizeMutatingAction } from '@/lib/operatorAuth';
import { enrichProposalsWithSignatures } from '@/lib/proposalEnrichment';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  assertDevnetWriteAllowed,
  ensureServerEnvLoaded,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ProposeRequestSchema = z.object({
  mode: z.string().optional(),
  assetSymbol: z.string().trim().min(1).optional(),
  monthlyBurnUsd: z.number().positive().finite().optional(),
  dryRun: z.boolean().optional(),
});

export async function POST(request: Request): Promise<NextResponse<ProposeApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'write:propose', 15, {
      traceSteps: [],
      receipts: [],
    });
    if (rateLimited) {
      return rateLimited as NextResponse<ProposeApiResponse>;
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = ProposeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          status: 'ERROR',
          code: 'INVALID_REQUEST',
          traceSteps: [],
          receipts: [],
          error: `Invalid request payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        },
        { status: 400 },
      );
    }

    assertDevnetWriteAllowed(parsed.data.mode);

    const auth = await authorizeMutatingAction(request, {
      actionKind: 'propose',
      workspaceRoot,
      isDryRun: parsed.data.dryRun,
    });
    if (!auth.allowed) {
      return NextResponse.json(
        {
          status: 'ERROR',
          code: auth.code,
          retryAfterMs: auth.retryAfterMs,
          traceSteps: [],
          receipts: [],
          error: auth.error,
        },
        {
          status: auth.statusCode,
          headers: auth.retryAfterMs
            ? { 'Retry-After': String(Math.max(1, Math.ceil(auth.retryAfterMs / 1000))) }
            : undefined,
        },
      );
    }

    const outcome = await proposeRebalanceIfBreached({
      mode: 'devnet',
      assetSymbol: parsed.data.assetSymbol,
      monthlyBurnUsd: parsed.data.monthlyBurnUsd,
      dryRun: parsed.data.dryRun,
    });

    if (outcome.status === 'UNAVAILABLE') {
      const retryAfterMs = outcome.retryAfterMs ?? 15_000;
      return NextResponse.json(
        {
          status: 'UNAVAILABLE',
          endpoint: outcome.endpoint,
          reason: outcome.reason,
          receipts: outcome.receipts,
          traceSteps: outcome.traceSteps,
        },
        {
          status: 503,
          headers: {
            'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
          },
        },
      );
    }

    if (outcome.status === 'PROPOSED') {
      recordProposalTxSignatures(
        outcome.proposal.proposalPda,
        [
          {
            label: 'VaultTx',
            signature: outcome.proposal.vaultTxSignature,
            explorerUrl:
              outcome.proposal.explorerVaultTxUrl ||
              getExplorerTxUrl(outcome.proposal.vaultTxSignature, 'devnet'),
          },
          {
            label: 'ProposalCreate',
            signature: outcome.proposal.proposalSignature,
            explorerUrl:
              outcome.proposal.explorerProposalUrl ||
              getExplorerTxUrl(outcome.proposal.proposalSignature, 'devnet'),
          },
        ],
        workspaceRoot,
      );
      invalidateDevnetApiCaches();

      const pUrl = getExplorerAddressUrl(outcome.proposal.proposalPda, 'devnet');
      const vUrl =
        outcome.proposal.explorerVaultTxUrl ||
        getExplorerTxUrl(outcome.proposal.vaultTxSignature, 'devnet');
      const cUrl =
        outcome.proposal.explorerProposalUrl ||
        getExplorerTxUrl(outcome.proposal.proposalSignature, 'devnet');
      const firstTranche = outcome.selectedPlan.tranches[0];

      const compactMessage = formatCompactTelegramAlert({
        event: 'PROPOSAL_DRAFTED',
        policyStatus: outcome.evaluation.policyEvaluation.overallStatus,
        paperTotalUsd: outcome.evaluation.valuation.paperTotalUsd,
        realizableTotalUsd: outcome.evaluation.valuation.realizableTotalUsd,
        stableRunwayMonths: outcome.evaluation.policyEvaluation.stableRunwayMonths,
        receiptCount: outcome.evaluation.receipts.length,
        receiptBundleSha256: outcome.evaluation.brief.receiptBundleSha256,
        transactionIndex: outcome.proposal.transactionIndex,
        assetSymbol: outcome.selectedPlan.symbol,
        trancheLabel: `Tranche 1/${outcome.selectedPlan.trancheCount} ($${(firstTranche?.usdAmount ?? 0).toFixed(2)})`,
        memoTag: outcome.proposal.memoTag,
        explorerLinks: [
          { label: 'Proposal PDA', url: pUrl },
          { label: 'VaultTx', url: vUrl },
          { label: 'ProposalCreate', url: cUrl },
        ],
      });
      await sendTelegramAlert(compactMessage);

      try {
        createRunStore({ workspaceRoot }).updateAlertState((prev) => ({
          ...prev,
          lastPolicyStatus: outcome.evaluation.policyEvaluation.overallStatus,
          lastOutcomeStatus: 'PROPOSED',
          inActiveBreach: true,
          lastAlertEvent: 'PROPOSAL_DRAFTED',
          lastAlertAtUtc: new Date().toISOString(),
          lastAlertProposalIndex: outcome.proposal.transactionIndex,
          updatedAtUtc: new Date().toISOString(),
        }));
      } catch {
        // Non-fatal alert-state sync
      }
    }

    let proposals: ConsoleProposalSummary[] | undefined;
    const multisigAddr = outcome.evaluation.multisigPda;
    if (multisigAddr) {
      try {
        const connection = createSolanaConnection('devnet', 'confirmed');
        const rawProposals = await listSquadsProposals(
          connection,
          parsePublicKey(multisigAddr, 'multisigPda'),
          'devnet',
          15,
        );
        proposals = await enrichProposalsWithSignatures({
          connection,
          mode: 'devnet',
          workspaceRoot,
          proposals: rawProposals,
          maxOnchainLookups: 5,
        });

        proposalsApiCache.set(`devnet:${multisigAddr}:15`, {
          status: 'OK',
          mode: 'devnet',
          multisigPda: multisigAddr,
          vaultPda: outcome.evaluation.vaultPda ?? null,
          threshold: proposals[0]?.threshold ?? null,
          transactionIndex: proposals[0]?.transactionIndex ?? null,
          isDirectVaultOnly: false,
          squadsBackupUrl: SQUADS_DEVNET_APP_URL,
          proposals,
        });
      } catch {
        proposals = undefined;
      }
    }

    if (outcome.status === 'SKIPPED') {
      return NextResponse.json({
        status: 'SKIPPED',
        reason: outcome.reason,
        evaluation: outcome.evaluation,
        selectedPlan: outcome.selectedPlan,
        existingTransactionIndex: outcome.existingTransactionIndex,
        existingProposalPda: outcome.existingProposalPda,
        memoTag: outcome.memoTag,
        traceSteps: outcome.traceSteps,
        receipts: outcome.evaluation.receipts,
        proposals,
      });
    }

    return NextResponse.json({
      status: 'PROPOSED',
      evaluation: outcome.evaluation,
      selectedPlan: outcome.selectedPlan,
      proposal: outcome.proposal,
      traceSteps: outcome.traceSteps,
      receipts: outcome.evaluation.receipts,
      proposals,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        code: safeErr.code,
        retryAfterMs: safeErr.retryAfterMs,
        traceSteps: [],
        receipts: [],
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
