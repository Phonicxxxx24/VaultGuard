import path from 'node:path';
import dotenv from 'dotenv';
import {
  createRunStore,
  createSolanaConnection,
  evaluateTreasury,
  findWorkspaceRootDir,
  listSquadsProposals,
  parsePublicKey,
  proposeRebalanceIfBreached,
  type TraceStep,
} from '@vaultguard/core';
import {
  processDaemonAlertTransitions,
  type ExecutedProposalSnapshot,
} from './alerts';
import { checkProposalCooldown } from './cooldown';
import { startTelegramBotPolling } from './telegramBot';

const WORKSPACE_ROOT = findWorkspaceRootDir();
dotenv.config({ path: path.join(WORKSPACE_ROOT, '.env') });

const runStore = createRunStore({ workspaceRoot: WORKSPACE_ROOT });

export interface DaemonRunRecord {
  runId: string;
  timestampUtc: string;
  mode: 'devnet';
  multisigPda: string | null;
  vaultPda: string | null;
  outcomeStatus:
    | 'COMPLIANT'
    | 'PROPOSED'
    | 'SKIPPED_COOLDOWN'
    | 'BLOCKED'
    | 'UNAVAILABLE'
    | 'ERROR';
  overallPolicyStatus: string | null;
  paperTotalUsd: number | null;
  realizableTotalUsd: number | null;
  liquidityHaircutUsd: number | null;
  stableRunwayMonths: number | null;
  cooldown: {
    checked: boolean;
    inCooldown: boolean;
    existingTransactionIndex?: number;
    existingProposalPda?: string;
    existingMemo?: string | null;
  };
  proposal: {
    transactionIndex: number;
    proposalPda: string;
    transactionPda: string;
    vaultTxSignature: string;
    proposalSignature: string;
    memoTag: string;
  } | null;
  receiptCount: number;
  receiptBundleSha256: string | null;
  briefHeadline: string | null;
  errorMessage?: string;
  traceSteps: TraceStep[];
}

function appendRunRecord(record: DaemonRunRecord): void {
  runStore.appendRun(record);
}

async function fetchExecutedProposalsSnapshot(
  multisigAddr: string | null,
): Promise<ExecutedProposalSnapshot[]> {
  if (!multisigAddr) {
    return [];
  }
  try {
    const connection = createSolanaConnection('devnet', 'confirmed');
    const proposals = await listSquadsProposals(
      connection,
      parsePublicKey(multisigAddr, 'multisigPda'),
      'devnet',
      15,
    );
    return proposals
      .filter((p) => p.status === 'Executed')
      .map((p) => ({
        transactionIndex: p.transactionIndex,
        proposalPda: p.proposalPda,
        explorerProposalUrl: p.explorerProposalUrl,
      }));
  } catch {
    return [];
  }
}

export async function runDaemonCycle(): Promise<DaemonRunRecord> {
  const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const timestampUtc = new Date().toISOString();

  try {
    const evalOutcome = await evaluateTreasury({ mode: 'devnet' });

    if (evalOutcome.status !== 'OK') {
      const record: DaemonRunRecord = {
        runId,
        timestampUtc,
        mode: 'devnet',
        multisigPda: process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() ?? null,
        vaultPda: process.env['SQUADS_DEVNET_VAULT_PDA']?.trim() ?? null,
        outcomeStatus: 'UNAVAILABLE',
        overallPolicyStatus: null,
        paperTotalUsd: null,
        realizableTotalUsd: null,
        liquidityHaircutUsd: null,
        stableRunwayMonths: null,
        cooldown: { checked: false, inCooldown: false },
        proposal: null,
        receiptCount: evalOutcome.receipts.length,
        receiptBundleSha256: null,
        briefHeadline: null,
        errorMessage: `${evalOutcome.endpoint}: ${evalOutcome.reason}`,
        traceSteps: evalOutcome.traceSteps,
      };
      appendRunRecord(record);
      await processDaemonAlertTransitions({ runStore, record });
      return record;
    }

    const evaluation = evalOutcome.result;
    const traceSteps = [...evalOutcome.traceSteps];

    if (evaluation.policyEvaluation.overallStatus === 'COMPLIANT') {
      const record: DaemonRunRecord = {
        runId,
        timestampUtc,
        mode: 'devnet',
        multisigPda: evaluation.multisigPda ?? null,
        vaultPda: evaluation.vaultPda ?? null,
        outcomeStatus: 'COMPLIANT',
        overallPolicyStatus: 'COMPLIANT',
        paperTotalUsd: evaluation.valuation.paperTotalUsd,
        realizableTotalUsd: evaluation.valuation.realizableTotalUsd,
        liquidityHaircutUsd: evaluation.valuation.liquidityHaircutUsd,
        stableRunwayMonths: evaluation.policyEvaluation.stableRunwayMonths,
        cooldown: { checked: false, inCooldown: false },
        proposal: null,
        receiptCount: evaluation.receipts.length,
        receiptBundleSha256: evaluation.brief.receiptBundleSha256,
        briefHeadline: evaluation.brief.headline,
        traceSteps,
      };
      appendRunRecord(record);
      const alertState = runStore.readAlertState();
      const executedProposals =
        alertState.inActiveBreach || alertState.lastAlertProposalIndex !== null
          ? await fetchExecutedProposalsSnapshot(evaluation.multisigPda ?? null)
          : [];
      await processDaemonAlertTransitions({
        runStore,
        record,
        executedProposals,
      });
      return record;
    }

    const executablePlan = evaluation.trancheSummary.plans
      .filter((p) => !p.blocked && p.tranches.length > 0)
      .sort((a, b) => b.slippageSavedUsd - a.slippageSavedUsd)[0];

    if (!executablePlan) {
      const record: DaemonRunRecord = {
        runId,
        timestampUtc,
        mode: 'devnet',
        multisigPda: evaluation.multisigPda ?? null,
        vaultPda: evaluation.vaultPda ?? null,
        outcomeStatus: 'BLOCKED',
        overallPolicyStatus: evaluation.policyEvaluation.overallStatus,
        paperTotalUsd: evaluation.valuation.paperTotalUsd,
        realizableTotalUsd: evaluation.valuation.realizableTotalUsd,
        liquidityHaircutUsd: evaluation.valuation.liquidityHaircutUsd,
        stableRunwayMonths: evaluation.policyEvaluation.stableRunwayMonths,
        cooldown: { checked: false, inCooldown: false },
        proposal: null,
        receiptCount: evaluation.receipts.length,
        receiptBundleSha256: evaluation.brief.receiptBundleSha256,
        briefHeadline: evaluation.brief.headline,
        traceSteps,
      };
      appendRunRecord(record);
      await processDaemonAlertTransitions({
        runStore,
        record,
        executedProposals: await fetchExecutedProposalsSnapshot(evaluation.multisigPda ?? null),
      });
      return record;
    }

    // Cooldown deduplication check against live onchain Squads v4 Active proposals
    const multisigAddr = evaluation.multisigPda;
    if (!multisigAddr) {
      throw new Error('Missing multisigPda on Devnet evaluation result.');
    }
    const connection = createSolanaConnection('devnet', 'confirmed');
    const multisigPda = parsePublicKey(multisigAddr, 'multisigPda');
    const tCooldown = Date.now();
    const cooldown = await checkProposalCooldown({
      connection,
      multisigPda,
      assetMint: executablePlan.mint,
      trancheNumber: 1,
    });

    if (cooldown.inCooldown) {
      traceSteps.push({
        step: 'Cooldown Check',
        status: 'SKIPPED',
        detail: `Active proposal #${String(cooldown.existingTransactionIndex)} (${cooldown.existingProposalPda ?? ''}) already exists; skipping duplicate draft.`,
        durationMs: Date.now() - tCooldown,
        timestampUtc: new Date().toISOString(),
      });

      const record: DaemonRunRecord = {
        runId,
        timestampUtc,
        mode: 'devnet',
        multisigPda: multisigAddr,
        vaultPda: evaluation.vaultPda ?? null,
        outcomeStatus: 'SKIPPED_COOLDOWN',
        overallPolicyStatus: evaluation.policyEvaluation.overallStatus,
        paperTotalUsd: evaluation.valuation.paperTotalUsd,
        realizableTotalUsd: evaluation.valuation.realizableTotalUsd,
        liquidityHaircutUsd: evaluation.valuation.liquidityHaircutUsd,
        stableRunwayMonths: evaluation.policyEvaluation.stableRunwayMonths,
        cooldown: {
          checked: true,
          inCooldown: true,
          existingTransactionIndex: cooldown.existingTransactionIndex,
          existingProposalPda: cooldown.existingProposalPda,
          existingMemo: cooldown.existingMemo,
        },
        proposal: null,
        receiptCount: evaluation.receipts.length,
        receiptBundleSha256: evaluation.brief.receiptBundleSha256,
        briefHeadline: evaluation.brief.headline,
        traceSteps,
      };
      appendRunRecord(record);
      await processDaemonAlertTransitions({
        runStore,
        record,
        executedProposals: await fetchExecutedProposalsSnapshot(multisigAddr),
      });
      return record;
    }

    traceSteps.push({
      step: 'Cooldown Check',
      status: 'OK',
      detail: 'No conflicting Active proposal onchain; proceeding to draft Tranche 1.',
      durationMs: Date.now() - tCooldown,
      timestampUtc: new Date().toISOString(),
    });

    const proposeOutcome = await proposeRebalanceIfBreached({
      mode: 'devnet',
      assetSymbol: executablePlan.symbol,
    });

    if (proposeOutcome.status === 'PROPOSED') {
      const record: DaemonRunRecord = {
        runId,
        timestampUtc,
        mode: 'devnet',
        multisigPda: multisigAddr,
        vaultPda: evaluation.vaultPda ?? null,
        outcomeStatus: 'PROPOSED',
        overallPolicyStatus: evaluation.policyEvaluation.overallStatus,
        paperTotalUsd: evaluation.valuation.paperTotalUsd,
        realizableTotalUsd: evaluation.valuation.realizableTotalUsd,
        liquidityHaircutUsd: evaluation.valuation.liquidityHaircutUsd,
        stableRunwayMonths: evaluation.policyEvaluation.stableRunwayMonths,
        cooldown: { checked: true, inCooldown: false },
        proposal: {
          transactionIndex: proposeOutcome.proposal.transactionIndex,
          proposalPda: proposeOutcome.proposal.proposalPda,
          transactionPda: proposeOutcome.proposal.transactionPda,
          vaultTxSignature: proposeOutcome.proposal.vaultTxSignature,
          proposalSignature: proposeOutcome.proposal.proposalSignature,
          memoTag: proposeOutcome.proposal.memoTag,
        },
        receiptCount: evaluation.receipts.length,
        receiptBundleSha256: evaluation.brief.receiptBundleSha256,
        briefHeadline: evaluation.brief.headline,
        traceSteps: proposeOutcome.traceSteps,
      };
      appendRunRecord(record);
      await processDaemonAlertTransitions({
        runStore,
        record,
        executedProposals: await fetchExecutedProposalsSnapshot(multisigAddr),
      });
      return record;
    }

    const fallbackStatus =
      proposeOutcome.status === 'SKIPPED' && proposeOutcome.reason === 'ACTIVE_PROPOSAL_EXISTS'
        ? 'SKIPPED_COOLDOWN'
        : proposeOutcome.status === 'UNAVAILABLE'
          ? 'UNAVAILABLE'
          : 'BLOCKED';

    const record: DaemonRunRecord = {
      runId,
      timestampUtc,
      mode: 'devnet',
      multisigPda: multisigAddr,
      vaultPda: evaluation.vaultPda ?? null,
      outcomeStatus: fallbackStatus,
      overallPolicyStatus: evaluation.policyEvaluation.overallStatus,
      paperTotalUsd: evaluation.valuation.paperTotalUsd,
      realizableTotalUsd: evaluation.valuation.realizableTotalUsd,
      liquidityHaircutUsd: evaluation.valuation.liquidityHaircutUsd,
      stableRunwayMonths: evaluation.policyEvaluation.stableRunwayMonths,
      cooldown:
        fallbackStatus === 'SKIPPED_COOLDOWN' && proposeOutcome.status === 'SKIPPED'
          ? {
              checked: true,
              inCooldown: true,
              existingTransactionIndex: proposeOutcome.existingTransactionIndex,
              existingProposalPda: proposeOutcome.existingProposalPda,
            }
          : { checked: true, inCooldown: false },
      proposal: null,
      receiptCount: evaluation.receipts.length,
      receiptBundleSha256: evaluation.brief.receiptBundleSha256,
      briefHeadline: evaluation.brief.headline,
      traceSteps: proposeOutcome.traceSteps,
    };
    appendRunRecord(record);
    await processDaemonAlertTransitions({
      runStore,
      record,
      executedProposals: await fetchExecutedProposalsSnapshot(multisigAddr),
    });
    return record;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const record: DaemonRunRecord = {
      runId,
      timestampUtc,
      mode: 'devnet',
      multisigPda: process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() ?? null,
      vaultPda: process.env['SQUADS_DEVNET_VAULT_PDA']?.trim() ?? null,
      outcomeStatus: 'ERROR',
      overallPolicyStatus: null,
      paperTotalUsd: null,
      realizableTotalUsd: null,
      liquidityHaircutUsd: null,
      stableRunwayMonths: null,
      cooldown: { checked: false, inCooldown: false },
      proposal: null,
      receiptCount: 0,
      receiptBundleSha256: null,
      briefHeadline: null,
      errorMessage,
      traceSteps: [],
    };
    appendRunRecord(record);
    await processDaemonAlertTransitions({ runStore, record });
    return record;
  }
}

async function main(): Promise<void> {
  const runOnce = (process.env['RUN_ONCE'] ?? '').trim().toLowerCase() === 'true';
  const intervalMs = Math.max(
    10_000,
    Number(process.env['DAEMON_INTERVAL_MS'] ?? '600000') || 600_000,
  );

  console.log(
    `[VaultGuard Daemon] Starting (runOnce=${String(runOnce)}, intervalMs=${intervalMs}, log=${runStore.runsPath})`,
  );

  const firstRun = await runDaemonCycle();
  console.log(
    `[VaultGuard Daemon] ${firstRun.runId} outcome=${firstRun.outcomeStatus} policy=${String(firstRun.overallPolicyStatus)} cooldown=${String(firstRun.cooldown.inCooldown)} receipts=${firstRun.receiptCount}`,
  );
  if (firstRun.proposal) {
    console.log(
      `[VaultGuard Daemon] Drafted Proposal #${firstRun.proposal.transactionIndex} (${firstRun.proposal.proposalPda}) memo=${firstRun.proposal.memoTag}`,
    );
  }
  if (firstRun.outcomeStatus === 'ERROR') {
    console.error(`[VaultGuard Daemon] Error: ${firstRun.errorMessage ?? 'unknown'}`);
    if (runOnce) {
      process.exit(1);
    }
  }

  if (runOnce) {
    return;
  }

  const telegramPolling = startTelegramBotPolling({
    workspaceRoot: WORKSPACE_ROOT,
  });

  let running = false;
  const timer = setInterval(() => {
    if (running) {
      return;
    }
    running = true;
    void runDaemonCycle()
      .then((res) => {
        console.log(
          `[VaultGuard Daemon] ${res.runId} outcome=${res.outcomeStatus} policy=${String(res.overallPolicyStatus)} cooldown=${String(res.cooldown.inCooldown)}`,
        );
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);

  const shutdown = (): void => {
    clearInterval(timer);
    telegramPolling?.stop();
    console.log('[VaultGuard Daemon] Stopped.');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectCliExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  path.basename(process.argv[1]).toLowerCase() === 'index.ts';

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error('[VaultGuard Daemon] Fatal error:', err);
    process.exit(1);
  });
}
