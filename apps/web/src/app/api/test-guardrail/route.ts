import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSolanaConnection,
  listSquadsProposals,
  parsePublicKey,
  parseSecretKeyFromEnv,
  proveInitiateOnlyGuardrail,
} from '@vaultguard/core';
import type { GuardrailApiResponse } from '@/lib/consoleTypes';
import { authorizeMutatingAction } from '@/lib/operatorAuth';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  HttpActionError,
  assertDevnetWriteAllowed,
  ensureServerEnvLoaded,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const GuardrailRequestSchema = z.object({
  mode: z.string().optional(),
  transactionIndex: z.number().int().positive().optional(),
});

export async function POST(request: Request): Promise<NextResponse<GuardrailApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'write:guardrail', 15);
    if (rateLimited) {
      return rateLimited as NextResponse<GuardrailApiResponse>;
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = GuardrailRequestSchema.safeParse(rawBody);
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
      actionKind: 'guardrail',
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
    const agentKeypair = parseSecretKeyFromEnv('AGENT_PROPOSER_SECRET_KEY');

    let targetTxIndex = parsed.data.transactionIndex;
    if (targetTxIndex === undefined) {
      const proposals = await listSquadsProposals(connection, multisigPda, 'devnet', 20);
      const active = proposals.find((p) => p.status === 'Active');
      if (!active) {
        throw new HttpActionError(
          400,
          'No Active Squads v4 proposal found on Devnet. Draft a Tranche 1 proposal first so the Initiate-only agent can attempt proposalApprove against a live Active proposal.',
          'NO_ACTIVE_PROPOSAL',
        );
      }
      targetTxIndex = active.transactionIndex;
    }

    const guardrailProof = await proveInitiateOnlyGuardrail({
      connection,
      multisigPda,
      transactionIndex: BigInt(targetTxIndex),
      agentKeypair,
    });

    return NextResponse.json({
      status: 'OK',
      guardrailProof,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        code: safeErr.code,
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
