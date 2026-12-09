import type { Connection, Keypair, PublicKey } from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import { confirmSignature, sanitizeRpcErrorText } from './connection';

export interface GuardrailProofResult {
  passed: boolean;
  agentPubkey: string;
  multisigPda: string;
  proposalPda: string;
  transactionIndex: number;
  permissionsMask: number;
  hasInitiate: boolean;
  hasVote: boolean;
  hasExecute: boolean;
  errorName: string;
  errorCode: number | null;
  programId: string | null;
  preflightUsed: boolean;
  rejectedInPreflight: boolean;
  txSignature: string | null;
  rejectionSummary: string;
  errorMessage: string;
  logs: string[];
  verifiedAtUtc: string;
}

export interface ParsedRejectionDetails {
  name: string;
  code: number | null;
  programId: string | null;
  message: string;
  logs: string[];
  isUnauthorized: boolean;
}

export function extractRejectionDetails(err: unknown): ParsedRejectionDetails {
  const errObj = err as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    logs?: unknown;
    transactionLogs?: unknown;
  };

  const rawName = typeof errObj?.name === 'string' ? errObj.name : 'UnknownError';
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = sanitizeRpcErrorText(rawMessage);
  const rawLogs = Array.isArray(errObj?.logs)
    ? errObj.logs
    : Array.isArray(errObj?.transactionLogs)
      ? errObj.transactionLogs
      : [];
  const logs = rawLogs.map((l) => sanitizeRpcErrorText(String(l)));
  const combinedText = `${rawName} ${message} ${logs.join('\n')}`;

  // Parse actual error code from err.code or Anchor/Solana logs (never hardcoded)
  let code: number | null = typeof errObj?.code === 'number' ? errObj.code : null;
  if (code === null) {
    const errNumMatch = combinedText.match(/Error Number:\s*(\d+)/i);
    if (errNumMatch?.[1]) {
      code = Number(errNumMatch[1]);
    } else {
      const hexMatch = combinedText.match(/custom program error:\s*0x([0-9a-f]+)/i);
      if (hexMatch?.[1]) {
        code = Number.parseInt(hexMatch[1], 16);
      }
    }
  }

  // Parse Anchor error name from logs if error wrapper had generic name (e.g. SendTransactionError)
  const anchorNameMatch = combinedText.match(/Error Code:\s*([A-Za-z0-9_]+)/);
  const name = anchorNameMatch?.[1]
    ? anchorNameMatch[1]
    : rawName;

  // Parse failing/invoked program ID directly from logs
  let programId: string | null = null;
  for (const logLine of logs) {
    const failedMatch = logLine.match(/^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) failed:/);
    if (failedMatch?.[1]) {
      programId = failedMatch[1];
      break;
    }
  }
  if (!programId) {
    for (const logLine of logs) {
      const invokeMatch = logLine.match(/^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[/);
      if (invokeMatch?.[1]) {
        programId = invokeMatch[1];
        break;
      }
    }
  }

  const isUnauthorized =
    name === 'Unauthorized' ||
    name === 'UnauthorizedError' ||
    code === 6004 ||
    combinedText.includes('Unauthorized') ||
    combinedText.includes('Attempted to perform an unauthorized action') ||
    combinedText.includes('0x1774') ||
    combinedText.includes('6004');

  return { name, code, programId, message, logs, isUnauthorized };
}

export function buildGuardrailRejectionSummary(params: {
  errorName: string;
  errorCode: number | null;
  programId: string | null;
  preflightUsed: boolean;
  rejectedInPreflight: boolean;
  txSignature: string | null;
}): string {
  const { errorName, errorCode, programId, preflightUsed, rejectedInPreflight, txSignature } = params;
  const codePart = errorCode !== null ? `code ${errorCode}` : 'no numeric code';
  const programPart = programId ?? 'program ID not present in logs';
  const preflightPart = preflightUsed ? 'preflight enabled' : 'preflight skipped';

  if (rejectedInPreflight) {
    return `Rejected in preflight simulation (${preflightPart}) by ${programPart} with ${errorName} (${codePart}) — zero fees burned.`;
  }
  const sigPart = txSignature ? ` (tx ${txSignature})` : '';
  return `Rejected onchain (${preflightPart}) by ${programPart} with ${errorName} (${codePart})${sigPart}.`;
}

/**
 * Cryptographic onchain guardrail verification:
 * Deliberately invokes proposalApprove using the Initiate-only agent keypair
 * and confirms Solana's Squads v4 program rejects it with Unauthorized (6004).
 */
export async function proveInitiateOnlyGuardrail(params: {
  connection: Connection;
  multisigPda: PublicKey;
  transactionIndex: bigint;
  agentKeypair: Keypair;
  feePayer?: Keypair;
  skipPreflight?: boolean;
}): Promise<GuardrailProofResult> {
  const {
    connection,
    multisigPda,
    transactionIndex,
    agentKeypair,
    feePayer,
    skipPreflight = false,
  } = params;
  const [proposalPda] = multisig.getProposalPda({
    multisigPda,
    transactionIndex,
  });

  const msInfo = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);
  const agentMember = msInfo.members.find((m) => m.key.equals(agentKeypair.publicKey));

  if (!agentMember) {
    throw new Error(
      `Agent key ${agentKeypair.publicKey.toBase58()} is not a member of multisig ${multisigPda.toBase58()}.`,
    );
  }

  const hasInitiate = multisig.types.Permissions.has(
    agentMember.permissions,
    multisig.types.Permission.Initiate,
  );
  const hasVote = multisig.types.Permissions.has(
    agentMember.permissions,
    multisig.types.Permission.Vote,
  );
  const hasExecute = multisig.types.Permissions.has(
    agentMember.permissions,
    multisig.types.Permission.Execute,
  );

  if (!hasInitiate || hasVote || hasExecute) {
    throw new Error(
      `Agent permissions invalid for Initiate-only guardrail: mask=${agentMember.permissions.mask} (initiate=${String(hasInitiate)}, vote=${String(hasVote)}, execute=${String(hasExecute)}).`,
    );
  }

  const preflightUsed = !skipPreflight;
  let broadcastedSig: string | null = null;

  try {
    broadcastedSig = await multisig.rpc.proposalApprove({
      connection,
      feePayer: feePayer ?? agentKeypair,
      member: agentKeypair,
      multisigPda,
      transactionIndex,
      sendOptions: skipPreflight ? { skipPreflight: true } : undefined,
    });
    await confirmSignature(connection, broadcastedSig, 'confirmed');
    throw new Error(
      `CRITICAL SECURITY FAILURE: Initiate-only agent succeeded in proposalApprove (${broadcastedSig})!`,
    );
  } catch (err) {
    const details = extractRejectionDetails(err);
    if (!details.isUnauthorized) {
      throw new Error(
        `proposalApprove rejected with unexpected error instead of Squads Unauthorized: [${details.name} / code=${String(details.code)}] ${details.message}`,
      );
    }

    const rejectedInPreflight = preflightUsed && broadcastedSig === null;
    const rejectionSummary = buildGuardrailRejectionSummary({
      errorName: details.name,
      errorCode: details.code,
      programId: details.programId,
      preflightUsed,
      rejectedInPreflight,
      txSignature: broadcastedSig,
    });

    return {
      passed: true,
      agentPubkey: agentKeypair.publicKey.toBase58(),
      multisigPda: multisigPda.toBase58(),
      proposalPda: proposalPda.toBase58(),
      transactionIndex: Number(transactionIndex),
      permissionsMask: agentMember.permissions.mask,
      hasInitiate,
      hasVote,
      hasExecute,
      errorName: details.name,
      errorCode: details.code,
      programId: details.programId,
      preflightUsed,
      rejectedInPreflight,
      txSignature: broadcastedSig,
      rejectionSummary,
      errorMessage: details.message,
      logs: details.logs,
      verifiedAtUtc: new Date().toISOString(),
    };
  }
}
