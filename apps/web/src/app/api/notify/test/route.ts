import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  escapeTelegramHtml,
  getExplorerAddressUrl,
  isTelegramBotConfigured,
  sendTelegramAlert,
} from '@vaultguard/core';
import type { TelegramTestApiResponse } from '@/lib/consoleTypes';
import { authorizeMutatingAction } from '@/lib/operatorAuth';
import { enforceWebRateLimit } from '@/lib/rateLimit';
import { ensureServerEnvLoaded, sanitizeServerErrorMessage } from '@/lib/serverContext';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NotifyTestBodySchema = z.object({
  mode: z.enum(['devnet', 'mainnet']).optional(),
  summary: z.string().trim().max(500).optional(),
});

export async function POST(request: Request): Promise<NextResponse<TelegramTestApiResponse>> {
  try {
    const workspaceRoot = ensureServerEnvLoaded();
    const rateLimited = enforceWebRateLimit(request, 'write:notify', 15, { sent: false });
    if (rateLimited) {
      return rateLimited as NextResponse<TelegramTestApiResponse>;
    }

    const auth = await authorizeMutatingAction(request, {
      actionKind: 'notify',
      workspaceRoot,
    });
    if (!auth.allowed) {
      return NextResponse.json(
        {
          status: 'ERROR',
          sent: false,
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

    const rawBody = await request.json().catch(() => ({}));
    const parsed = NotifyTestBodySchema.safeParse(rawBody);
    const mode = parsed.success ? (parsed.data.mode ?? 'devnet') : 'devnet';
    const summary = parsed.success ? parsed.data.summary : undefined;

    if (!isTelegramBotConfigured()) {
      return NextResponse.json({
        status: 'SKIPPED',
        sent: false,
        reason: 'Telegram bot token or chat ID is not configured on the server.',
      });
    }

    const multisigAddr = process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim();
    const nowUtc = new Date().toISOString();
    const lines = [
      '<b>VaultGuard Test Telegram Ping</b>',
      `• <b>Console Mode:</b> ${escapeTelegramHtml(mode.toUpperCase())}`,
      `• <b>Timestamp:</b> <code>${escapeTelegramHtml(nowUtc)}</code>`,
    ];
    if (multisigAddr) {
      lines.push(
        `• <b>Devnet Multisig:</b> <a href="${escapeTelegramHtml(getExplorerAddressUrl(multisigAddr, 'devnet'))}">${escapeTelegramHtml(multisigAddr)}</a>`,
      );
    }
    if (summary) {
      lines.push(`• <b>Summary:</b> ${escapeTelegramHtml(summary)}`);
    }
    lines.push('• <b>Slash Commands:</b> /status · /news · /tranches · /proposals · /help');

    const result = await sendTelegramAlert(lines.join('\n'));
    if (result.skipped) {
      return NextResponse.json({
        status: 'SKIPPED',
        sent: false,
        reason: 'Telegram bot token or chat ID is not configured on the server.',
      });
    }
    if (!result.sent) {
      return NextResponse.json(
        {
          status: 'ERROR',
          sent: false,
          error: result.error ?? 'Failed to deliver Telegram ping.',
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      status: 'OK',
      sent: true,
      messageId: result.messageId,
    });
  } catch (err) {
    const safeErr = sanitizeServerErrorMessage(err);
    return NextResponse.json(
      {
        status: 'ERROR',
        sent: false,
        code: safeErr.code,
        retryAfterMs: safeErr.retryAfterMs,
        error: safeErr.message,
      },
      { status: safeErr.statusCode },
    );
  }
}
