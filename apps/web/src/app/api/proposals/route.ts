import { NextResponse } from 'next/server';
import * as multisig from '@sqds/multisig';
import {
  SQUADS_DEVNET_APP_URL,
  createSolanaConnection,
  fetchSquadsMultisigAccount,
  listSquadsProposals,
  parsePublicKey,
} from '@vaultguard/core';
import { proposalsApiCache } from '@/lib/apiCache';
import type { OperatingMode, ProposalsApiResponse } from '@/lib/consoleTypes';
import { enrichProposalsWithSignatures } from '@/lib/proposalEnrichment';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  HttpActionError,
  ensureServerEnvLoaded,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse<ProposalsApiResponse>> {
  let mode: OperatingMode = 'devnet';
  let cacheKey: string | null = null;
  let targetAddr: string | undefined;

  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'read:proposals', 60, {
      mode: 'devnet',
      multisigPda: null,
      vaultPda: null,
      threshold: null,
      transactionIndex: null,
      isDirectVaultOnly: false,
      squadsBackupUrl: SQUADS_DEVNET_APP_URL,
      proposals: [],
    });
    if (rateLimited) {
      return rateLimited as NextResponse<ProposalsApiResponse>;
    }

    const url = new URL(request.url);
    const rawMode = url.searchParams.get('mode')?.trim() ?? 'devnet';
    if (rawMode !== 'devnet' && rawMode !== 'mainnet') {
      throw new HttpActionError(
        400,
        `Invalid mode "${rawMode}". Expected "devnet" or "mainnet".`,
        'INVALID_MODE',
      );
    }
    mode = rawMode;

    const rawLimit = Number(url.searchParams.get('limit') ?? '15');
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(50, Math.floor(rawLimit)) : 15;
    const forceRefresh = url.searchParams.get('forceRefresh') === 'true';

    const requestedPda = url.searchParams.get('multisigPda')?.trim();
    targetAddr =
      requestedPda && requestedPda.length > 0
        ? requestedPda
        : mode === 'devnet'
          ? process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim()
          : undefined;

    if (!targetAddr) {
      throw new HttpActionError(
        400,
        mode === 'devnet'
          ? 'Missing SQUADS_DEVNET_MULTISIG_PDA in environment.'
          : 'Mainnet mode requires a multisigPda query parameter.',
        'MISSING_MULTISIG_PDA',
      );
    }

    const targetPubkey = parsePublicKey(targetAddr, 'multisigPda');
    cacheKey = `${mode}:${targetPubkey.toBase58()}:${limit}`;

    const { value, cached } = await proposalsApiCache.getOrLoad(
      cacheKey,
      forceRefresh,
      async (): Promise<ProposalsApiResponse> => {
        const connection = createSolanaConnection(mode, 'confirmed');
        const msInfo = await fetchSquadsMultisigAccount(connection, targetPubkey, mode);
        const [vaultPda] = multisig.getVaultPda({ multisigPda: targetPubkey, index: 0 });
        const rawProposals = await listSquadsProposals(connection, targetPubkey, mode, limit);
        const proposals = await enrichProposalsWithSignatures({
          connection,
          mode,
          workspaceRoot,
          proposals: rawProposals,
          maxOnchainLookups: 5,
        });

        return {
          status: 'OK',
          mode,
          multisigPda: targetPubkey.toBase58(),
          vaultPda: vaultPda.toBase58(),
          threshold: msInfo.threshold,
          transactionIndex: Number(msInfo.transactionIndex),
          isDirectVaultOnly: false,
          squadsBackupUrl: SQUADS_DEVNET_APP_URL,
          stale: false,
          proposals,
        };
      },
    );

    return NextResponse.json({
      ...value,
      cached,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    if (safeErr.statusCode === 503) {
      const lastGood = cacheKey ? proposalsApiCache.getLastGood(cacheKey) : null;
      const retryAfterMs = safeErr.retryAfterMs ?? 15_000;
      const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));

      return NextResponse.json(
        {
          status: 'UNAVAILABLE',
          mode,
          multisigPda: lastGood?.value.multisigPda ?? targetAddr ?? null,
          vaultPda: lastGood?.value.vaultPda ?? null,
          threshold: lastGood?.value.threshold ?? null,
          transactionIndex: lastGood?.value.transactionIndex ?? null,
          isDirectVaultOnly: false,
          squadsBackupUrl: SQUADS_DEVNET_APP_URL,
          stale: Boolean(lastGood),
          lastGoodAtUtc: lastGood?.savedAtUtc,
          retryAfterMs,
          endpoint: safeErr.endpoint ?? `solana.rpc.${mode}`,
          reason: safeErr.message,
          proposals: lastGood?.value.proposals ?? [],
        },
        {
          status: 503,
          headers: {
            'Retry-After': String(retryAfterSec),
          },
        },
      );
    }

    return NextResponse.json(
      {
        status: 'ERROR',
        mode,
        code: safeErr.code ?? 'PROPOSALS_ERROR',
        multisigPda: null,
        vaultPda: null,
        threshold: null,
        transactionIndex: null,
        isDirectVaultOnly: false,
        squadsBackupUrl: SQUADS_DEVNET_APP_URL,
        proposals: [],
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
