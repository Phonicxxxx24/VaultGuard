import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  type Connection,
} from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import { formatMemoTag } from '../receipts';
import type { OperatingMode } from '../types';
import {
  SQUADS_DEVNET_APP_URL,
  SolanaConfigError,
  confirmSignature,
  explorerUrl,
  getExplorerTxUrl,
  withSolanaRpcErrorHandling,
} from './connection';
import { WSOL_MINT } from './vaultReader';

export const SPL_MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export type SquadsProposalStatusLabel =
  | 'Draft'
  | 'Active'
  | 'Approved'
  | 'Rejected'
  | 'Executing'
  | 'Executed'
  | 'Cancelled'
  | 'Unknown';

export interface SquadsProposalSummary {
  transactionIndex: number;
  proposalPda: string;
  transactionPda: string;
  status: SquadsProposalStatusLabel;
  threshold: number;
  approvedCount: number;
  approvedMembers: string[];
  rejectedMembers: string[];
  cancelledMembers: string[];
  creator: string | null;
  memo: string | null;
  accountKeys: string[];
  squadsBackupUrl: string;
  explorerProposalUrl: string;
}

export interface UnsignedProposalPreview {
  multisigPda: string | null;
  vaultPda: string;
  assetSymbol: string;
  onchainMint: string;
  tokenAmount: number;
  trancheNumber: number;
  totalTranches: number;
  memoTag: string;
  destinationWallet: string;
  instructions: Array<{
    programId: string;
    description: string;
    keys: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
    dataBase64: string;
  }>;
  compiledMessageBase64: string;
}

export type ProposeTrancheResult =
  | {
      skipped: true;
      reason: 'ACTIVE_PROPOSAL_EXISTS';
      existingTransactionIndex: number;
      existingProposalPda: string;
      memoTag: string;
    }
  | {
      skipped: false;
      transactionIndex: number;
      proposalPda: string;
      transactionPda: string;
      vaultTxSignature: string;
      proposalSignature: string;
      memoTag: string;
      explorerVaultTxUrl: string;
      explorerProposalUrl: string;
      squadsBackupUrl: string;
    };

export interface HumanApproveExecuteResult {
  transactionIndex: number;
  proposalPda: string;
  approve1Signature: string;
  approve2Signature: string;
  executeSignature: string;
  explorerApprove1Url: string;
  explorerApprove2Url: string;
  explorerExecuteUrl: string;
  squadsBackupUrl: string;
}

function getProposalStatusLabel(
  status: multisig.generated.ProposalStatus,
): SquadsProposalStatusLabel {
  if (multisig.types.isProposalStatusActive(status)) {
    return 'Active';
  }
  if (multisig.types.isProposalStatusApproved(status)) {
    return 'Approved';
  }
  if (multisig.types.isProposalStatusExecuted(status)) {
    return 'Executed';
  }
  if (multisig.types.isProposalStatusRejected(status)) {
    return 'Rejected';
  }
  if (multisig.types.isProposalStatusCancelled(status)) {
    return 'Cancelled';
  }
  if (status.__kind === 'Draft') {
    return 'Draft';
  }
  if (status.__kind === 'Executing') {
    return 'Executing';
  }
  return 'Unknown';
}

function extractMemoFromVaultTx(txAccount: multisig.generated.VaultTransaction): string | null {
  const keys = txAccount.message.accountKeys;
  for (const ix of txAccount.message.instructions) {
    const progKey = keys[ix.programIdIndex];
    if (progKey && progKey.equals(SPL_MEMO_PROGRAM_ID)) {
      return Buffer.from(ix.data).toString('utf8');
    }
  }
  return null;
}

/**
 * Fetches and validates a Squads v4 Multisig account onchain.
 * Throws SolanaRpcUnavailableError (503) on RPC failure and SolanaConfigError (400)
 * when the address does not exist or is not a Squads v4 Multisig account.
 */
export async function fetchSquadsMultisigAccount(
  connection: Connection,
  multisigPda: PublicKey,
  mode: OperatingMode,
): Promise<multisig.generated.Multisig> {
  const accountInfo = await withSolanaRpcErrorHandling(mode, 'getAccountInfo(multisigPda)', () =>
    connection.getAccountInfo(multisigPda, 'confirmed'),
  );

  if (!accountInfo) {
    throw new SolanaConfigError(
      `No account found at ${multisigPda.toBase58()} on ${mode}; expected a Squads v4 Multisig PDA.`,
      'NON_SQUADS_ADDRESS',
    );
  }

  if (!accountInfo.owner.equals(multisig.PROGRAM_ID)) {
    throw new SolanaConfigError(
      `Address ${multisigPda.toBase58()} is owned by ${accountInfo.owner.toBase58()}, not Squads v4 program ${multisig.PROGRAM_ID.toBase58()}.`,
      'NON_SQUADS_ADDRESS',
    );
  }

  try {
    return multisig.accounts.Multisig.fromAccountInfo(accountInfo, 0)[0];
  } catch (err) {
    throw new SolanaConfigError(
      `Address ${multisigPda.toBase58()} is not a valid Squads v4 Multisig account: ${err instanceof Error ? err.message : String(err)}`,
      'NON_SQUADS_ADDRESS',
    );
  }
}

/**
 * Lists recent Squads v4 proposals for a Multisig PDA with status, votes, and embedded Memo tags.
 */
export async function listSquadsProposals(
  connection: Connection,
  multisigPda: PublicKey,
  mode: OperatingMode,
  limit = 10,
): Promise<SquadsProposalSummary[]> {
  const msInfo = await fetchSquadsMultisigAccount(connection, multisigPda, mode);
  const latestIndex = Number(msInfo.transactionIndex);
  if (!Number.isFinite(latestIndex) || latestIndex <= 0) {
    return [];
  }

  const startIndex = Math.max(1, latestIndex - Math.max(1, limit) + 1);
  const summaries: SquadsProposalSummary[] = [];

  for (let idx = latestIndex; idx >= startIndex; idx--) {
    const txIndex = BigInt(idx);
    const [proposalPda] = multisig.getProposalPda({
      multisigPda,
      transactionIndex: txIndex,
    });
    const [transactionPda] = multisig.getTransactionPda({
      multisigPda,
      index: txIndex,
    });

    const proposalAccountInfo = await withSolanaRpcErrorHandling(
      mode,
      `getAccountInfo(proposal#${idx})`,
      () => connection.getAccountInfo(proposalPda, 'confirmed'),
    );
    if (!proposalAccountInfo) {
      continue;
    }

    let proposal: multisig.generated.Proposal;
    try {
      proposal = multisig.accounts.Proposal.fromAccountInfo(proposalAccountInfo, 0)[0];
    } catch {
      continue;
    }

    let creator: string | null = null;
    let memo: string | null = null;
    let accountKeys: string[] = [];

    const txAccountInfo = await withSolanaRpcErrorHandling(
      mode,
      `getAccountInfo(transaction#${idx})`,
      () => connection.getAccountInfo(transactionPda, 'confirmed'),
    );
    if (txAccountInfo) {
      try {
        const vaultTx = multisig.accounts.VaultTransaction.fromAccountInfo(txAccountInfo, 0)[0];
        creator = vaultTx.creator.toBase58();
        memo = extractMemoFromVaultTx(vaultTx);
        accountKeys = vaultTx.message.accountKeys.map((k) => k.toBase58());
      } catch {
        // Proposal may reference a ConfigTransaction rather than a VaultTransaction
      }
    }

    summaries.push({
      transactionIndex: idx,
      proposalPda: proposalPda.toBase58(),
      transactionPda: transactionPda.toBase58(),
      status: getProposalStatusLabel(proposal.status),
      threshold: msInfo.threshold,
      approvedCount: proposal.approved.length,
      approvedMembers: proposal.approved.map((k) => k.toBase58()),
      rejectedMembers: proposal.rejected.map((k) => k.toBase58()),
      cancelledMembers: proposal.cancelled.map((k) => k.toBase58()),
      creator,
      memo,
      accountKeys,
      squadsBackupUrl: SQUADS_DEVNET_APP_URL,
      explorerProposalUrl: explorerUrl('address', proposalPda.toBase58(), mode),
    });
  }

  return summaries;
}

export interface BuildRebalanceInstructionsParams {
  vaultPda: PublicKey;
  settlementPubkey: PublicKey;
  onchainMint: PublicKey;
  decimals: number;
  tokenAmount: number;
  isNativeSol: boolean;
  tokenProgramId: PublicKey;
  trancheNumber: number;
  totalTranches: number;
  receiptBundleSha256: string;
}

export function buildRebalanceInstructions(params: BuildRebalanceInstructionsParams): {
  instructions: TransactionInstruction[];
  descriptions: string[];
  memoTag: string;
  baseUnits: bigint;
} {
  const {
    vaultPda,
    settlementPubkey,
    onchainMint,
    decimals,
    tokenAmount,
    isNativeSol,
    tokenProgramId,
    trancheNumber,
    totalTranches,
    receiptBundleSha256,
  } = params;

  const memoTag = formatMemoTag(trancheNumber, totalTranches, receiptBundleSha256);
  const instructions: TransactionInstruction[] = [];
  const descriptions: string[] = [];
  let baseUnits = 0n;

  if (isNativeSol || onchainMint.toBase58() === WSOL_MINT) {
    const lamports = BigInt(Math.max(1, Math.floor(tokenAmount * LAMPORTS_PER_SOL)));
    baseUnits = lamports;
    instructions.push(
      SystemProgram.transfer({
        fromPubkey: vaultPda,
        toPubkey: settlementPubkey,
        lamports: Number(lamports),
      }),
    );
    descriptions.push(`Transfer ${tokenAmount.toFixed(6)} SOL from Vault 0 to settlement`);
  } else {
    const effectiveTokenProgram = tokenProgramId.equals(TOKEN_2022_PROGRAM_ID)
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;

    const sourceAta = getAssociatedTokenAddressSync(
      onchainMint,
      vaultPda,
      true,
      effectiveTokenProgram,
    );
    const destinationAta = getAssociatedTokenAddressSync(
      onchainMint,
      settlementPubkey,
      true,
      effectiveTokenProgram,
    );

    const scale = 10 ** decimals;
    baseUnits = BigInt(Math.max(1, Math.floor(tokenAmount * scale)));

    instructions.push(
      createAssociatedTokenAccountIdempotentInstruction(
        vaultPda,
        destinationAta,
        settlementPubkey,
        onchainMint,
        effectiveTokenProgram,
      ),
    );
    descriptions.push(`Ensure settlement ATA for mint ${onchainMint.toBase58()}`);

    instructions.push(
      createTransferCheckedInstruction(
        sourceAta,
        onchainMint,
        destinationAta,
        vaultPda,
        baseUnits,
        decimals,
        [],
        effectiveTokenProgram,
      ),
    );
    descriptions.push(
      `Transfer ${tokenAmount.toFixed(Math.min(6, decimals))} tokens (${baseUnits.toString()} base units) from Vault 0 to settlement`,
    );
  }

  instructions.push(
    new TransactionInstruction({
      programId: SPL_MEMO_PROGRAM_ID,
      keys: [{ pubkey: vaultPda, isSigner: true, isWritable: false }],
      data: Buffer.from(memoTag, 'utf8'),
    }),
  );
  descriptions.push(`Attach SPL Memo receipt proof: ${memoTag}`);

  return { instructions, descriptions, memoTag, baseUnits };
}

/**
 * Builds an inspectable unsigned proposal TransactionMessage preview (used by Mainnet Read Mode).
 */
export async function buildUnsignedProposalPreview(params: {
  connection: Connection;
  multisigPda: string | null;
  vaultPda: PublicKey;
  settlementPubkey: PublicKey;
  assetSymbol: string;
  onchainMint: PublicKey;
  decimals: number;
  tokenAmount: number;
  isNativeSol: boolean;
  tokenProgramId: PublicKey;
  trancheNumber: number;
  totalTranches: number;
  receiptBundleSha256: string;
}): Promise<UnsignedProposalPreview> {
  const { instructions, descriptions, memoTag } = buildRebalanceInstructions(params);
  const { blockhash } = await params.connection.getLatestBlockhash('confirmed');

  const txMessage = new TransactionMessage({
    payerKey: params.vaultPda,
    recentBlockhash: blockhash,
    instructions,
  });

  const compiled = txMessage.compileToV0Message();

  return {
    multisigPda: params.multisigPda,
    vaultPda: params.vaultPda.toBase58(),
    assetSymbol: params.assetSymbol,
    onchainMint: params.onchainMint.toBase58(),
    tokenAmount: params.tokenAmount,
    trancheNumber: params.trancheNumber,
    totalTranches: params.totalTranches,
    memoTag,
    destinationWallet: params.settlementPubkey.toBase58(),
    instructions: instructions.map((ix, i) => ({
      programId: ix.programId.toBase58(),
      description: descriptions[i] ?? 'Instruction',
      keys: ix.keys.map((k) => ({
        pubkey: k.pubkey.toBase58(),
        isSigner: k.isSigner,
        isWritable: k.isWritable,
      })),
      dataBase64: ix.data.toString('base64'),
    })),
    compiledMessageBase64: Buffer.from(compiled.serialize()).toString('base64'),
  };
}

/**
 * Submits a real Squads v4 VaultTransaction + Active Proposal on Devnet as the Initiate-only agent.
 * Includes cooldown deduplication so identical active proposals are not duplicated.
 */
export async function submitAgentRebalanceProposal(params: {
  connection: Connection;
  multisigPda: PublicKey;
  agentKeypair: Keypair;
  settlementPubkey: PublicKey;
  assetSymbol: string;
  onchainMint: PublicKey;
  decimals: number;
  tokenAmount: number;
  isNativeSol: boolean;
  tokenProgramId: PublicKey;
  trancheNumber: number;
  totalTranches: number;
  receiptBundleSha256: string;
  skipCooldown?: boolean;
}): Promise<ProposeTrancheResult> {
  const {
    connection,
    multisigPda,
    agentKeypair,
    onchainMint,
    trancheNumber,
    totalTranches,
    receiptBundleSha256,
    skipCooldown = false,
  } = params;

  const memoTag = formatMemoTag(trancheNumber, totalTranches, receiptBundleSha256);

  if (!skipCooldown) {
    const existing = await listSquadsProposals(connection, multisigPda, 'devnet', 15);
    const matchingActive = existing.find(
      (p) =>
        p.status === 'Active' &&
        (p.accountKeys.includes(onchainMint.toBase58()) ||
          (p.memo !== null && p.memo.startsWith(`VG|T${trancheNumber}/`))),
    );
    if (matchingActive) {
      return {
        skipped: true,
        reason: 'ACTIVE_PROPOSAL_EXISTS',
        existingTransactionIndex: matchingActive.transactionIndex,
        existingProposalPda: matchingActive.proposalPda,
        memoTag,
      };
    }
  }

  const info = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);
  const nextTxIndex = BigInt(Number(info.transactionIndex) + 1);
  const [vaultPda] = multisig.getVaultPda({ multisigPda, index: 0 });
  const [proposalPda] = multisig.getProposalPda({
    multisigPda,
    transactionIndex: nextTxIndex,
  });
  const [transactionPda] = multisig.getTransactionPda({
    multisigPda,
    index: nextTxIndex,
  });

  const { instructions } = buildRebalanceInstructions({
    ...params,
    vaultPda,
  });

  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const transactionMessage = new TransactionMessage({
    payerKey: vaultPda,
    recentBlockhash: blockhash,
    instructions,
  });

  // Step 1: vaultTransactionCreate (creator: PublicKey, feePayer: Keypair)
  const vaultTxSignature = await multisig.rpc.vaultTransactionCreate({
    connection,
    feePayer: agentKeypair,
    multisigPda,
    transactionIndex: nextTxIndex,
    creator: agentKeypair.publicKey,
    vaultIndex: 0,
    ephemeralSigners: 0,
    transactionMessage,
    memo: memoTag,
  });
  await confirmSignature(connection, vaultTxSignature, 'confirmed');

  // Step 2: proposalCreate (creator: Keypair, feePayer: Keypair)
  const proposalSignature = await multisig.rpc.proposalCreate({
    connection,
    feePayer: agentKeypair,
    creator: agentKeypair,
    multisigPda,
    transactionIndex: nextTxIndex,
    isDraft: false,
  });
  await confirmSignature(connection, proposalSignature, 'confirmed');

  return {
    skipped: false,
    transactionIndex: Number(nextTxIndex),
    proposalPda: proposalPda.toBase58(),
    transactionPda: transactionPda.toBase58(),
    vaultTxSignature,
    proposalSignature,
    memoTag,
    explorerVaultTxUrl: getExplorerTxUrl(vaultTxSignature, 'devnet'),
    explorerProposalUrl: getExplorerTxUrl(proposalSignature, 'devnet'),
    squadsBackupUrl: SQUADS_DEVNET_APP_URL,
  };
}

/**
 * Executes 2-of-2 human approval and vault execution on Devnet.
 */
export async function approveAndExecuteAsHumans(params: {
  connection: Connection;
  multisigPda: PublicKey;
  transactionIndex: bigint;
  signer1: Keypair;
  signer2: Keypair;
}): Promise<HumanApproveExecuteResult> {
  const { connection, multisigPda, transactionIndex, signer1, signer2 } = params;
  const [proposalPda] = multisig.getProposalPda({
    multisigPda,
    transactionIndex,
  });

  const approve1Signature = await multisig.rpc.proposalApprove({
    connection,
    feePayer: signer1,
    member: signer1,
    multisigPda,
    transactionIndex,
    memo: 'VaultGuard human signer 1 approval',
  });
  await confirmSignature(connection, approve1Signature, 'confirmed');

  const approve2Signature = await multisig.rpc.proposalApprove({
    connection,
    feePayer: signer2,
    member: signer2,
    multisigPda,
    transactionIndex,
    memo: 'VaultGuard human signer 2 approval',
  });
  await confirmSignature(connection, approve2Signature, 'confirmed');

  const executeSignature = await multisig.rpc.vaultTransactionExecute({
    connection,
    feePayer: signer1,
    multisigPda,
    transactionIndex,
    member: signer1.publicKey,
    signers: [signer1],
  });
  await confirmSignature(connection, executeSignature, 'confirmed');

  return {
    transactionIndex: Number(transactionIndex),
    proposalPda: proposalPda.toBase58(),
    approve1Signature,
    approve2Signature,
    executeSignature,
    explorerApprove1Url: getExplorerTxUrl(approve1Signature, 'devnet'),
    explorerApprove2Url: getExplorerTxUrl(approve2Signature, 'devnet'),
    explorerExecuteUrl: getExplorerTxUrl(executeSignature, 'devnet'),
    squadsBackupUrl: SQUADS_DEVNET_APP_URL,
  };
}
