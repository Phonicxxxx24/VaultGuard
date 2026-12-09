import { PublicKey, type Connection } from '@solana/web3.js';
import {
  createRunStore,
  getExplorerTxUrl,
  type OperatingMode,
  type SquadsProposalSummary,
} from '@vaultguard/core';
import { getRecordedProposalTxSignatures } from './apiCache';
import type {
  ConsoleProposalSummary,
  DaemonRunRecord,
  ProposalTxSignatureLink,
} from './consoleTypes';

function readDaemonProposalSignatures(
  workspaceRoot: string,
  mode: OperatingMode,
): Map<string, ProposalTxSignatureLink[]> {
  const map = new Map<string, ProposalTxSignatureLink[]>();
  const store = createRunStore({ workspaceRoot });
  const { runs } = store.readRuns(250);

  for (const item of runs) {
    const rec = item as unknown as DaemonRunRecord;
    if (!rec.proposal?.proposalPda) {
      continue;
    }
    const list = map.get(rec.proposal.proposalPda) ?? [];
    if (
      rec.proposal.vaultTxSignature &&
      !list.some((x) => x.signature === rec.proposal!.vaultTxSignature)
    ) {
      list.push({
        label: 'VaultTx',
        signature: rec.proposal.vaultTxSignature,
        explorerUrl: getExplorerTxUrl(rec.proposal.vaultTxSignature, mode),
      });
    }
    if (
      rec.proposal.proposalSignature &&
      !list.some((x) => x.signature === rec.proposal!.proposalSignature)
    ) {
      list.push({
        label: 'ProposalCreate',
        signature: rec.proposal.proposalSignature,
        explorerUrl: getExplorerTxUrl(rec.proposal.proposalSignature, mode),
      });
    }
    map.set(rec.proposal.proposalPda, list);
  }

  return map;
}

/**
 * Enriches Squads v4 proposals with labeled Solana Explorer transaction signature links,
 * combining daemon JSONL history, in-session records, and bounded onchain signature lookups.
 */
export async function enrichProposalsWithSignatures(params: {
  connection: Connection;
  mode: OperatingMode;
  workspaceRoot: string;
  proposals: SquadsProposalSummary[];
  maxOnchainLookups?: number;
}): Promise<ConsoleProposalSummary[]> {
  const { connection, mode, workspaceRoot, proposals, maxOnchainLookups = 5 } = params;
  const daemonSigs = readDaemonProposalSignatures(workspaceRoot, mode);
  const enriched: ConsoleProposalSummary[] = [];

  for (let i = 0; i < proposals.length; i++) {
    const proposal = proposals[i]!;
    const merged: ProposalTxSignatureLink[] = [];
    const seen = new Set<string>();

    const pushLink = (link: ProposalTxSignatureLink): void => {
      if (!link.signature || seen.has(link.signature)) {
        return;
      }
      seen.add(link.signature);
      merged.push(link);
    };

    for (const item of daemonSigs.get(proposal.proposalPda) ?? []) {
      pushLink(item);
    }
    for (const item of getRecordedProposalTxSignatures(proposal.proposalPda, workspaceRoot)) {
      pushLink(item);
    }

    if (i < maxOnchainLookups) {
      try {
        const [propSigs, txSigs] = await Promise.all([
          connection.getSignaturesForAddress(new PublicKey(proposal.proposalPda), { limit: 6 }),
          proposal.transactionPda
            ? connection.getSignaturesForAddress(new PublicKey(proposal.transactionPda), {
                limit: 4,
              })
            : Promise.resolve([]),
        ]);

        const okTxSigs = txSigs.filter((s) => s.err === null).reverse(); // oldest -> newest
        const okPropSigs = propSigs.filter((s) => s.err === null).reverse(); // oldest -> newest

        // Oldest signature on VaultTransaction PDA is typically vaultTransactionCreate
        if (okTxSigs.length > 0 && !merged.some((m) => m.label === 'VaultTx')) {
          const sig = okTxSigs[0]!.signature;
          pushLink({
            label: 'VaultTx',
            signature: sig,
            explorerUrl: getExplorerTxUrl(sig, mode),
          });
        }

        // Oldest signature on Proposal PDA is typically proposalCreate
        if (okPropSigs.length > 0 && !merged.some((m) => m.label === 'ProposalCreate')) {
          const sig = okPropSigs[0]!.signature;
          pushLink({
            label: 'ProposalCreate',
            signature: sig,
            explorerUrl: getExplorerTxUrl(sig, mode),
          });
        }

        // If Executed, newest signature on Proposal / VaultTransaction PDA is vaultTransactionExecute
        if (proposal.status === 'Executed' && okPropSigs.length > 0) {
          const execSig = okPropSigs[okPropSigs.length - 1]!.signature;
          pushLink({
            label: 'Execute',
            signature: execSig,
            explorerUrl: getExplorerTxUrl(execSig, mode),
          });
        }

        // Remaining confirmed proposal signatures (e.g. approvals)
        let approveIdx = 1;
        for (const info of okPropSigs) {
          if (!seen.has(info.signature)) {
            pushLink({
              label:
                proposal.status === 'Rejected' && approveIdx === okPropSigs.length
                  ? 'Reject'
                  : `Approve ${approveIdx}`,
              signature: info.signature,
              explorerUrl: getExplorerTxUrl(info.signature, mode),
            });
            approveIdx += 1;
          }
        }
      } catch {
        // Non-fatal: keep proposal row even if signature lookup hits RPC transient error
      }
    }

    enriched.push({
      ...proposal,
      txSignatures: merged,
    });
  }

  return enriched;
}
