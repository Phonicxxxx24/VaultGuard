import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resetDevnetDemoTreasury } from '@vaultguard/core';
import { invalidateDevnetApiCaches } from '@/lib/apiCache';
import type { AdminResetApiResponse } from '@/lib/consoleTypes';
import { authorizeMutatingAction } from '@/lib/operatorAuth';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import {
  assertDevnetWriteAllowed,
  ensureServerEnvLoaded,
  sanitizeServerErrorMessage,
} from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const AdminResetSchema = z.object({
  mode: z.string().optional(),
  keepActive: z.boolean().optional(),
});

export async function POST(request: Request): Promise<NextResponse<AdminResetApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const limited = enforceWebRateLimit(request, 'write:admin-reset', 10);
    if (limited) {
      return limited as NextResponse<AdminResetApiResponse>;
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = AdminResetSchema.safeParse(rawBody);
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
      actionKind: 'adminReset',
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

    const resetResult = await resetDevnetDemoTreasury({
      workspaceRoot,
      keepActive: parsed.data.keepActive,
    });
    invalidateDevnetApiCaches();

    return NextResponse.json({
      status: 'OK',
      resetResult,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        code: safeErr.code ?? 'ADMIN_RESET_ERROR',
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
