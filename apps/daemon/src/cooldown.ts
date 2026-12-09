import type { Connection, PublicKey } from '@solana/web3.js';
import {
  listSquadsProposals,
  type SquadsProposalSummary,
} from '@vaultguard/core';

export interface CooldownCheckResult {
  inCooldown: boolean;
  reason?: 'ACTIVE_PROPOSAL_EXISTS';
  activeProposals: SquadsProposalSummary[];
  existingTransactionIndex?: number;
  existingProposalPda?: string;
  existingMemo?: string | null;
}

/**
 * Inspects recent onchain Squads v4 proposals to prevent duplicate drafts
 * while an Active VaultGuard rebalance proposal is already awaiting human approval.
 */
export async function checkProposalCooldown(params: {
  connection: Connection;
  multisigPda: PublicKey;
  assetMint?: string;
  trancheNumber?: number;
  limit?: number;
}): Promise<CooldownCheckResult> {
  const { connection, multisigPda, assetMint, trancheNumber, limit = 15 } = params;
  const proposals = await listSquadsProposals(connection, multisigPda, 'devnet', limit);
  const activeProposals = proposals.filter((p) => p.status === 'Active');

  const matching = activeProposals.find((proposal) => {
    if (assetMint && proposal.accountKeys.includes(assetMint)) {
      return true;
    }
    if (trancheNumber !== undefined && proposal.memo?.startsWith(`VG|T${trancheNumber}/`)) {
      return true;
    }
    if (proposal.memo?.startsWith('VG|')) {
      return true;
    }
    return false;
  });

  if (matching) {
    return {
      inCooldown: true,
      reason: 'ACTIVE_PROPOSAL_EXISTS',
      activeProposals,
      existingTransactionIndex: matching.transactionIndex,
      existingProposalPda: matching.proposalPda,
      existingMemo: matching.memo,
    };
  }

  return {
    inCooldown: false,
    activeProposals,
  };
}
