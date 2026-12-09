import {
  formatCompactTelegramAlert,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  sendTelegramAlert,
  type AlertTransitionState,
  type RunStore,
  type TelegramSendResult,
  type VaultGuardAlertEvent,
} from '@vaultguard/core';

export interface DaemonAlertRunSummary {
  runId: string;
  timestampUtc: string;
  multisigPda: string | null;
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
  proposal: {
    transactionIndex: number;
    proposalPda: string;
    transactionPda?: string;
    vaultTxSignature: string;
    proposalSignature: string;
    memoTag: string;
  } | null;
  receiptCount: number;
  receiptBundleSha256: string | null;
}

export interface ExecutedProposalSnapshot {
  transactionIndex: number;
  proposalPda: string;
  explorerProposalUrl?: string;
}

export interface TransitionAlertResult {
  emittedEvents: VaultGuardAlertEvent[];
  alertMessages: string[];
  state: AlertTransitionState;
}

/**
 * Evaluates daemon outcome + onchain executed proposals against persisted RunStore
 * alert state, emitting Telegram notifications ONLY on genuine state transitions:
 * - PROPOSAL_EXECUTED
 * - PROPOSAL_DRAFTED
 * - BREACH_STARTED
 * - BREACH_CLEARED
 * Never alerts on SKIPPED_COOLDOWN or repeated identical states.
 */
export async function processDaemonAlertTransitions(options: {
  runStore: RunStore;
  record: DaemonAlertRunSummary;
  executedProposals?: ReadonlyArray<ExecutedProposalSnapshot>;
  sendAlertFn?: (message: string) => Promise<TelegramSendResult>;
}): Promise<TransitionAlertResult> {
  const { runStore, record, executedProposals = [] } = options;
  const sendAlertFn = options.sendAlertFn ?? ((msg: string) => sendTelegramAlert(msg));
  const prev = runStore.readAlertState();

  const emittedEvents: VaultGuardAlertEvent[] = [];
  const alertMessages: string[] = [];

  const sortedExecuted = executedProposals
    .slice()
    .sort((a, b) => a.transactionIndex - b.transactionIndex);
  const highestExecutedIndex =
    sortedExecuted.length > 0
      ? sortedExecuted[sortedExecuted.length - 1]!.transactionIndex
      : null;

  let nextExecutedIndex = prev.lastAlertExecutedIndex;

  if (sortedExecuted.length > 0 && highestExecutedIndex !== null) {
    if (prev.lastAlertExecutedIndex !== null) {
      const newlyExecuted = sortedExecuted.filter(
        (p) => p.transactionIndex > prev.lastAlertExecutedIndex!,
      );
      for (const execProp of newlyExecuted) {
        const pUrl =
          execProp.explorerProposalUrl || getExplorerAddressUrl(execProp.proposalPda, 'devnet');
        const msg = formatCompactTelegramAlert({
          event: 'PROPOSAL_EXECUTED',
          policyStatus: record.overallPolicyStatus ?? record.outcomeStatus,
          paperTotalUsd: record.paperTotalUsd,
          realizableTotalUsd: record.realizableTotalUsd,
          stableRunwayMonths: record.stableRunwayMonths,
          receiptCount: record.receiptCount,
          receiptBundleSha256: record.receiptBundleSha256,
          transactionIndex: execProp.transactionIndex,
          explorerLinks: [{ label: 'Proposal PDA', url: pUrl }],
        });
        await sendAlertFn(msg);
        emittedEvents.push('PROPOSAL_EXECUTED');
        alertMessages.push(msg);
      }
      nextExecutedIndex = Math.max(prev.lastAlertExecutedIndex, highestExecutedIndex);
    } else if (prev.lastAlertProposalIndex !== null) {
      const newlyExecuted = sortedExecuted.filter(
        (p) => p.transactionIndex >= prev.lastAlertProposalIndex!,
      );
      for (const execProp of newlyExecuted) {
        const pUrl =
          execProp.explorerProposalUrl || getExplorerAddressUrl(execProp.proposalPda, 'devnet');
        const msg = formatCompactTelegramAlert({
          event: 'PROPOSAL_EXECUTED',
          policyStatus: record.overallPolicyStatus ?? record.outcomeStatus,
          paperTotalUsd: record.paperTotalUsd,
          realizableTotalUsd: record.realizableTotalUsd,
          stableRunwayMonths: record.stableRunwayMonths,
          receiptCount: record.receiptCount,
          receiptBundleSha256: record.receiptBundleSha256,
          transactionIndex: execProp.transactionIndex,
          explorerLinks: [{ label: 'Proposal PDA', url: pUrl }],
        });
        await sendAlertFn(msg);
        emittedEvents.push('PROPOSAL_EXECUTED');
        alertMessages.push(msg);
      }
      nextExecutedIndex = highestExecutedIndex;
    } else if (prev.lastOutcomeStatus === null) {
      // Cold baseline initialization: record existing onchain executed index without back-alerting
      nextExecutedIndex = highestExecutedIndex;
    }
  }

  let nextInActiveBreach = prev.inActiveBreach;
  let nextProposalIndex = prev.lastAlertProposalIndex;
  let nextLastAlertEvent =
    emittedEvents.length > 0 ? emittedEvents[emittedEvents.length - 1]! : prev.lastAlertEvent;
  let nextLastAlertAtUtc =
    emittedEvents.length > 0 ? record.timestampUtc : prev.lastAlertAtUtc;

  const isTransientFailure =
    record.outcomeStatus === 'UNAVAILABLE' || record.outcomeStatus === 'ERROR';

  if (!isTransientFailure) {
    if (record.outcomeStatus === 'PROPOSED' && record.proposal) {
      nextInActiveBreach = true;
      if (prev.lastAlertProposalIndex !== record.proposal.transactionIndex) {
        const msg = formatCompactTelegramAlert({
          event: 'PROPOSAL_DRAFTED',
          policyStatus: record.overallPolicyStatus ?? 'BREACH',
          paperTotalUsd: record.paperTotalUsd,
          realizableTotalUsd: record.realizableTotalUsd,
          stableRunwayMonths: record.stableRunwayMonths,
          receiptCount: record.receiptCount,
          receiptBundleSha256: record.receiptBundleSha256,
          transactionIndex: record.proposal.transactionIndex,
          memoTag: record.proposal.memoTag,
          explorerLinks: [
            {
              label: 'Proposal PDA',
              url: getExplorerAddressUrl(record.proposal.proposalPda, 'devnet'),
            },
            {
              label: 'VaultTx',
              url: getExplorerTxUrl(record.proposal.vaultTxSignature, 'devnet'),
            },
            {
              label: 'ProposalCreate',
              url: getExplorerTxUrl(record.proposal.proposalSignature, 'devnet'),
            },
          ],
        });
        await sendAlertFn(msg);
        emittedEvents.push('PROPOSAL_DRAFTED');
        alertMessages.push(msg);
        nextProposalIndex = record.proposal.transactionIndex;
        nextLastAlertEvent = 'PROPOSAL_DRAFTED';
        nextLastAlertAtUtc = record.timestampUtc;
      }
    } else if (record.outcomeStatus === 'SKIPPED_COOLDOWN') {
      // Strictly suppress alerts on cooldown while preserving active breach state
      nextInActiveBreach = true;
    } else if (
      record.outcomeStatus === 'BLOCKED' ||
      record.overallPolicyStatus === 'BREACH' ||
      record.overallPolicyStatus === 'BLOCKED'
    ) {
      if (!prev.inActiveBreach) {
        const multisigLinks = record.multisigPda
          ? [
              {
                label: 'Multisig PDA',
                url: getExplorerAddressUrl(record.multisigPda, 'devnet'),
              },
            ]
          : [];
        const msg = formatCompactTelegramAlert({
          event: 'BREACH_STARTED',
          policyStatus: record.overallPolicyStatus ?? 'BREACH',
          paperTotalUsd: record.paperTotalUsd,
          realizableTotalUsd: record.realizableTotalUsd,
          stableRunwayMonths: record.stableRunwayMonths,
          receiptCount: record.receiptCount,
          receiptBundleSha256: record.receiptBundleSha256,
          explorerLinks: multisigLinks,
          detail:
            record.outcomeStatus === 'BLOCKED'
              ? 'Breach detected; automated draft blocked by liquidity/exit guardrails.'
              : 'Treasury policy breach detected.',
        });
        await sendAlertFn(msg);
        emittedEvents.push('BREACH_STARTED');
        alertMessages.push(msg);
        nextLastAlertEvent = 'BREACH_STARTED';
        nextLastAlertAtUtc = record.timestampUtc;
      }
      nextInActiveBreach = true;
    } else if (record.outcomeStatus === 'COMPLIANT') {
      if (prev.inActiveBreach) {
        const multisigLinks = record.multisigPda
          ? [
              {
                label: 'Multisig PDA',
                url: getExplorerAddressUrl(record.multisigPda, 'devnet'),
              },
            ]
          : [];
        const msg = formatCompactTelegramAlert({
          event: 'BREACH_CLEARED',
          policyStatus: 'COMPLIANT',
          paperTotalUsd: record.paperTotalUsd,
          realizableTotalUsd: record.realizableTotalUsd,
          stableRunwayMonths: record.stableRunwayMonths,
          receiptCount: record.receiptCount,
          receiptBundleSha256: record.receiptBundleSha256,
          explorerLinks: multisigLinks,
          detail: 'All policy rules returned to COMPLIANT.',
        });
        await sendAlertFn(msg);
        emittedEvents.push('BREACH_CLEARED');
        alertMessages.push(msg);
        nextLastAlertEvent = 'BREACH_CLEARED';
        nextLastAlertAtUtc = record.timestampUtc;
      }
      nextInActiveBreach = false;
    }
  }

  const state = runStore.updateAlertState((current) => ({
    ...current,
    lastPolicyStatus: isTransientFailure
      ? current.lastPolicyStatus
      : record.overallPolicyStatus,
    lastOutcomeStatus: record.outcomeStatus,
    inActiveBreach: nextInActiveBreach,
    lastAlertEvent: nextLastAlertEvent,
    lastAlertAtUtc: nextLastAlertAtUtc,
    lastAlertProposalIndex: nextProposalIndex,
    lastAlertExecutedIndex: nextExecutedIndex,
    updatedAtUtc: record.timestampUtc,
  }));

  return {
    emittedEvents,
    alertMessages,
    state,
  };
}
