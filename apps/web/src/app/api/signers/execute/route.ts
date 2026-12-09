import { NextResponse } from 'next/server';
import * as multisig from '@sqds/multisig';
import { z } from 'zod';
import {
  SQUADS_DEVNET_APP_URL,
  approveAndExecuteAsHumans,
  confirmSignature,
  createRunStore,
  createSolanaConnection,
  evaluateTreasury,
  formatCompactTelegramAlert,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  listSquadsProposals,
  loadRuntimePolicyConfig,
  parsePublicKey,
  parseSecretKeyFromEnv,
  readSquadsVaultHoldings,
  sendTelegramAlert,
  type HumanApproveExecuteResult,
} from '@vaultguard/core';
import {
  invalidateDevnetApiCaches,
  proposalsApiCache,
  recordProposalTxSignatures,
} from '@/lib/apiCache';
import type {
  ExecuteSignersApiResponse,
  ProposalTxSignatureLink,
} from '@/lib/consoleTypes';
import { authorizeMutatingAction } from '@/lib/operatorAuth';
import { enrichProposalsWithSignatures } from '@/lib/proposalEnrichment';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  HttpActionError,
  assertDevnetWriteAllowed,
  ensureServerEnvLoaded,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ExecuteRequestSchema = z.object({
  mode: z.string().optional(),
  transactionIndex: z.number().int().positive().optional(),
});

export async function POST(request: Request): Promise<NextResponse<ExecuteSignersApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'write:execute', 15);
    if (rateLimited) {
      return rateLimited as NextResponse<ExecuteSignersApiResponse>;
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = ExecuteRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          status: 'ERROR',
          code: 'INVALID_REQUEST',
          error: `Invalid request payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        },
        { status: 400 },
      );
    }

    assertDevnetWriteAllowed(parsed.data.mode);

    const auth = await authorizeMutatingAction(request, {
      actionKind: 'execute',
      workspaceRoot,
    });
    if (!auth.allowed) {
      return NextResponse.json(
        {
          status: 'ERROR',
          code: auth.code,
          retryAfterMs: auth.retryAfterMs,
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

    const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
    if (!multisigAddr) {
      throw new HttpActionError(
        400,
        'Missing SQUADS_DEVNET_MULTISIG_PDA in server environment. Run npm run setup:devnet first.',
        'MISSING_MULTISIG_PDA',
      );
    }

    const connection = createSolanaConnection('devnet', 'confirmed');
    const multisigPda = parsePublicKey(multisigAddr, 'multisigPda');
    const signer1 = parseSecretKeyFromEnv('DEMO_SIGNER_1_SECRET_KEY');
    const signer2 = parseSecretKeyFromEnv('DEMO_SIGNER_2_SECRET_KEY');

    const proposalsBefore = await listSquadsProposals(connection, multisigPda, 'devnet', 20);
    const targetProposal = parsed.data.transactionIndex
      ? proposalsBefore.find((p) => p.transactionIndex === parsed.data.transactionIndex)
      : proposalsBefore.find((p) => p.status === 'Active' || p.status === 'Approved');

    if (!targetProposal) {
      throw new HttpActionError(
        404,
        parsed.data.transactionIndex
          ? `Squads v4 proposal #${parsed.data.transactionIndex} was not found on Devnet.`
          : 'No Active or Approved Squads v4 proposal found on Devnet to approve and execute.',
      );
    }

    if (targetProposal.status === 'Executed') {
      throw new HttpActionError(400, `Proposal #${targetProposal.transactionIndex} is already Executed.`);
    }
    if (targetProposal.status === 'Rejected' || targetProposal.status === 'Cancelled') {
      throw new HttpActionError(
        400,
        `Proposal #${targetProposal.transactionIndex} is ${targetProposal.status} and cannot be executed.`,
      );
    }

    const txIndexBigInt = BigInt(targetProposal.transactionIndex);
    let execution: HumanApproveExecuteResult;

    if (targetProposal.status === 'Active' && targetProposal.approvedMembers.length === 0) {
      execution = await approveAndExecuteAsHumans({
        connection,
        multisigPda,
        transactionIndex: txIndexBigInt,
        signer1,
        signer2,
      });
    } else {
      const approvedSet = new Set(targetProposal.approvedMembers);
      const [proposalPda] = multisig.getProposalPda({
        multisigPda,
        transactionIndex: txIndexBigInt,
      });

      let approve1Signature = '';
      let approve2Signature = '';

      if (targetProposal.status === 'Active') {
        if (!approvedSet.has(signer1.publicKey.toBase58())) {
          approve1Signature = await multisig.rpc.proposalApprove({
            connection,
            feePayer: signer1,
            member: signer1,
            multisigPda,
            transactionIndex: txIndexBigInt,
            memo: 'VaultGuard human signer 1 approval',
          });
          await confirmSignature(connection, approve1Signature, 'confirmed');
        }

        if (!approvedSet.has(signer2.publicKey.toBase58())) {
          approve2Signature = await multisig.rpc.proposalApprove({
            connection,
            feePayer: signer2,
            member: signer2,
            multisigPda,
            transactionIndex: txIndexBigInt,
            memo: 'VaultGuard human signer 2 approval',
          });
          await confirmSignature(connection, approve2Signature, 'confirmed');
        }
      }

      const executeSignature = await multisig.rpc.vaultTransactionExecute({
        connection,
        feePayer: signer1,
        multisigPda,
        transactionIndex: txIndexBigInt,
        member: signer1.publicKey,
        signers: [signer1],
      });
      await confirmSignature(connection, executeSignature, 'confirmed');

      execution = {
        transactionIndex: targetProposal.transactionIndex,
        proposalPda: proposalPda.toBase58(),
        approve1Signature,
        approve2Signature,
        executeSignature,
        explorerApprove1Url: approve1Signature ? getExplorerTxUrl(approve1Signature, 'devnet') : '',
        explorerApprove2Url: approve2Signature ? getExplorerTxUrl(approve2Signature, 'devnet') : '',
        explorerExecuteUrl: getExplorerTxUrl(executeSignature, 'devnet'),
        squadsBackupUrl: SQUADS_DEVNET_APP_URL,
      };
    }

    const sigLinks: ProposalTxSignatureLink[] = [];
    if (execution.approve1Signature) {
      sigLinks.push({
        label: 'Approve 1',
        signature: execution.approve1Signature,
        explorerUrl: execution.explorerApprove1Url,
      });
    }
    if (execution.approve2Signature) {
      sigLinks.push({
        label: 'Approve 2',
        signature: execution.approve2Signature,
        explorerUrl: execution.explorerApprove2Url,
      });
    }
    sigLinks.push({
      label: 'Execute',
      signature: execution.executeSignature,
      explorerUrl: execution.explorerExecuteUrl,
    });
    recordProposalTxSignatures(execution.proposalPda, sigLinks, workspaceRoot);
    invalidateDevnetApiCaches();

    const config = loadRuntimePolicyConfig(workspaceRoot);
    const [holdingsSnapshot, rawProposalsAfter] = await Promise.all([
      readSquadsVaultHoldings({
        connection,
        mode: 'devnet',
        address: multisigPda,
        config,
      }),
      listSquadsProposals(connection, multisigPda, 'devnet', 15),
    ]);

    const proposalsAfter = await enrichProposalsWithSignatures({
      connection,
      mode: 'devnet',
      workspaceRoot,
      proposals: rawProposalsAfter,
      maxOnchainLookups: 5,
    });

    proposalsApiCache.set(`devnet:${multisigAddr}:15`, {
      status: 'OK',
      mode: 'devnet',
      multisigPda: multisigAddr,
      vaultPda: holdingsSnapshot.vaultPda,
      threshold: holdingsSnapshot.multisigSummary?.threshold ?? null,
      transactionIndex: holdingsSnapshot.multisigSummary?.transactionIndex ?? null,
      isDirectVaultOnly: false,
      squadsBackupUrl: SQUADS_DEVNET_APP_URL,
      proposals: proposalsAfter,
    });

    let postPolicyStatus = 'EXECUTED';
    let postPaperUsd: number | null = null;
    let postRealizableUsd: number | null = null;
    let postStableRunwayMonths: number | null = null;
    let postReceiptCount = 1;
    let postBundleSha: string | null = holdingsSnapshot.chainReceipt.sha256 ?? null;

    try {
      const postEval = await evaluateTreasury({ mode: 'devnet' });
      if (postEval.status === 'OK') {
        postPolicyStatus = postEval.result.policyEvaluation.overallStatus;
        postPaperUsd = postEval.result.valuation.paperTotalUsd;
        postRealizableUsd = postEval.result.valuation.realizableTotalUsd;
        postStableRunwayMonths = postEval.result.policyEvaluation.stableRunwayMonths;
        postReceiptCount = postEval.result.receipts.length;
        postBundleSha = postEval.result.brief.receiptBundleSha256;
      }
    } catch {
      // Fall back to vault read receipt count if CoinGecko unavailable right after execute
    }

    const explorerLinks: Array<{ label: string; url: string }> = [
      { label: 'Proposal PDA', url: getExplorerAddressUrl(execution.proposalPda, 'devnet') },
    ];
    if (execution.explorerApprove1Url) {
      explorerLinks.push({ label: 'Approve 1', url: execution.explorerApprove1Url });
    }
    if (execution.explorerApprove2Url) {
      explorerLinks.push({ label: 'Approve 2', url: execution.explorerApprove2Url });
    }
    explorerLinks.push({ label: 'Execute Tx', url: execution.explorerExecuteUrl });

    const compactExecAlert = formatCompactTelegramAlert({
      event: 'PROPOSAL_EXECUTED',
      policyStatus: postPolicyStatus,
      paperTotalUsd: postPaperUsd,
      realizableTotalUsd: postRealizableUsd,
      stableRunwayMonths: postStableRunwayMonths,
      receiptCount: postReceiptCount,
      receiptBundleSha256: postBundleSha,
      transactionIndex: execution.transactionIndex,
      explorerLinks,
      detail: `2/2 human signers approved and executed proposal #${execution.transactionIndex}.`,
    });
    await sendTelegramAlert(compactExecAlert);

    try {
      const nowIso = new Date().toISOString();
      createRunStore({ workspaceRoot }).updateAlertState((prev) => ({
        ...prev,
        lastAlertExecutedIndex: Math.max(prev.lastAlertExecutedIndex ?? 0, execution.transactionIndex),
        lastAlertEvent: 'PROPOSAL_EXECUTED',
        lastAlertAtUtc: nowIso,
        updatedAtUtc: nowIso,
      }));
    } catch {
      // Non-fatal alert-state sync
    }

    return NextResponse.json({
      status: 'OK',
      execution,
      updatedHoldings: holdingsSnapshot.holdings,
      vaultPda: holdingsSnapshot.vaultPda,
      readAtUtc: holdingsSnapshot.readAtUtc,
      proposals: proposalsAfter,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        code: safeErr.code,
        retryAfterMs: safeErr.retryAfterMs,
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
