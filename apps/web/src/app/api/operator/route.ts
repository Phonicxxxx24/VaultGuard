import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createRunStore } from '@vaultguard/core';
import type { OperatorStatusApiResponse } from '@/lib/consoleTypes';
import {
  getPublicActionsMode,
  verifyDemoTokenRequest,
} from '@/lib/operatorAuth';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import { ensureServerEnvLoaded, sanitizeServerErrorMessage } from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse<OperatorStatusApiResponse>> {
  try {
    ensureServerEnvLoaded();
    const devnetConfigured = Boolean(process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim());
    const limited = enforceWebRateLimit(request, 'read:operator', 30, {
      publicActions: getPublicActionsMode(),
      tokenConfigured: false,
      unlocked: false,
      devnetConfigured,
    });
    if (limited) {
      return limited as NextResponse<OperatorStatusApiResponse>;
    }

    const tokenCheck = verifyDemoTokenRequest(request);
    if (tokenCheck.insecureHttp) {
      return NextResponse.json(
        {
          status: 'ERROR',
          publicActions: getPublicActionsMode(),
          tokenConfigured: tokenCheck.tokenConfigured,
          unlocked: false,
          devnetConfigured,
          code: 'HTTPS_REQUIRED',
          error: 'Operator token is rejected over plain HTTP in production. Use HTTPS or localhost.',
        },
        { status: 403 },
      );
    }

    return NextResponse.json({
      status: 'OK',
      publicActions: getPublicActionsMode(),
      tokenConfigured: tokenCheck.tokenConfigured,
      unlocked: tokenCheck.valid,
      devnetConfigured,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        publicActions: getPublicActionsMode(),
        tokenConfigured: false,
        unlocked: false,
        code: safeErr.code ?? 'OPERATOR_STATUS_ERROR',
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}

export async function POST(request: Request): Promise<NextResponse<OperatorStatusApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const limited = enforceWebRateLimit(request, 'write:operator', 15, {
      publicActions: getPublicActionsMode(),
      tokenConfigured: false,
      unlocked: false,
    });
    if (limited) {
      return limited as NextResponse<OperatorStatusApiResponse>;
    }

    const tokenCheck = verifyDemoTokenRequest(request);
    const publicActions = getPublicActionsMode();

    if (tokenCheck.insecureHttp) {
      return NextResponse.json(
        {
          status: 'ERROR',
          publicActions,
          tokenConfigured: tokenCheck.tokenConfigured,
          unlocked: false,
          code: 'HTTPS_REQUIRED',
          error: 'Operator token is rejected over plain HTTP in production. Use HTTPS or localhost.',
        },
        { status: 403 },
      );
    }

    if (!tokenCheck.tokenConfigured) {
      return NextResponse.json(
        {
          status: 'ERROR',
          publicActions,
          tokenConfigured: false,
          unlocked: false,
          code: 'OPERATOR_TOKEN_NOT_CONFIGURED',
          error: 'No operator token is configured on the server.',
        },
        { status: 403 },
      );
    }

    if (!tokenCheck.valid) {
      return NextResponse.json(
        {
          status: 'ERROR',
          publicActions,
          tokenConfigured: true,
          unlocked: false,
          code: 'INVALID_OPERATOR_TOKEN',
          error: 'Invalid operator token.',
        },
        { status: 403 },
      );
    }

    // Record hashed non-secret unlock audit session in RunStore
    try {
      const tokenHeader = request.headers.get('x-demo-token') ?? '';
      const fingerprint = crypto
        .createHash('sha256')
        .update(tokenHeader, 'utf8')
        .digest('hex')
        .slice(0, 12);
      const nowIso = new Date().toISOString();
      createRunStore({ workspaceRoot }).upsertSession({
        sessionId: `op_${fingerprint}`,
        kind: 'operator',
        createdAtUtc: nowIso,
        lastSeenAtUtc: nowIso,
      });
    } catch {
      // Non-fatal session log failure
    }

    const devnetConfigured = Boolean(process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim());
    return NextResponse.json({
      status: 'OK',
      publicActions,
      tokenConfigured: true,
      unlocked: true,
      devnetConfigured,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        publicActions: getPublicActionsMode(),
        tokenConfigured: false,
        unlocked: false,
        code: safeErr.code ?? 'OPERATOR_UNLOCK_ERROR',
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
