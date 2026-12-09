export interface TelegramSendResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: number;
  error?: string;
}

export interface SendTelegramOptions {
  fetchFn?: typeof globalThis.fetch;
  token?: string;
  chatId?: string | number;
}

const MAX_TELEGRAM_MESSAGE_CHARS = 4000;

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function truncateTelegramMessage(
  text: string,
  maxChars = MAX_TELEGRAM_MESSAGE_CHARS,
): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxChars - 24))}\n\n... [truncated]`;
}

export function isTelegramBotConfigured(): boolean {
  return Boolean(
    process.env['TELEGRAM_BOT_TOKEN']?.trim() &&
      process.env['TELEGRAM_CHAT_ID']?.trim(),
  );
}

/**
 * Sends an HTML-formatted message to a specific Telegram chat ID via Bot API.
 * Never throws on network or API failures so callers remain resilient.
 */
export async function sendTelegramMessage(
  chatId: string | number,
  message: string,
  options: Omit<SendTelegramOptions, 'chatId'> = {},
): Promise<TelegramSendResult> {
  const token = (options.token ?? process.env['TELEGRAM_BOT_TOKEN'])?.trim();
  if (!token) {
    return {
      sent: false,
      skipped: true,
      reason: 'TELEGRAM_BOT_TOKEN is not configured.',
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: truncateTelegramMessage(message),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    } | null;

    if (!response.ok || !data?.ok) {
      const errDetail =
        data?.description ?? `Telegram API returned HTTP ${response.status}`;
      return {
        sent: false,
        error: errDetail,
      };
    }

    return {
      sent: true,
      messageId: data.result?.message_id,
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Sends an HTML alert to the configured TELEGRAM_CHAT_ID.
 * Skips silently when TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset.
 */
export async function sendTelegramAlert(
  message: string,
  options: SendTelegramOptions = {},
): Promise<TelegramSendResult> {
  const token = (options.token ?? process.env['TELEGRAM_BOT_TOKEN'])?.trim();
  const chatIdRaw = options.chatId ?? process.env['TELEGRAM_CHAT_ID']?.trim();

  if (!token || chatIdRaw === undefined || String(chatIdRaw).trim() === '') {
    return {
      sent: false,
      skipped: true,
      reason: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset.',
    };
  }

  return sendTelegramMessage(chatIdRaw, message, {
    fetchFn: options.fetchFn,
    token,
  });
}

export type VaultGuardAlertEvent =
  | 'BREACH_STARTED'
  | 'PROPOSAL_DRAFTED'
  | 'PROPOSAL_EXECUTED'
  | 'BREACH_CLEARED';

export interface CompactTelegramAlertPayload {
  event: VaultGuardAlertEvent;
  policyStatus: string;
  paperTotalUsd?: number | null;
  realizableTotalUsd?: number | null;
  stableRunwayMonths?: number | null;
  receiptCount?: number | null;
  receiptBundleSha256?: string | null;
  transactionIndex?: number | null;
  assetSymbol?: string | null;
  trancheLabel?: string | null;
  memoTag?: string | null;
  explorerLinks?: ReadonlyArray<{ label: string; url: string }>;
  consoleUrl?: string | null;
  detail?: string | null;
}

export function getConsolePublicUrl(): string {
  const webPort = process.env['PORT']?.trim() || process.env['WEB_PORT']?.trim() || '3000';
  const raw =
    process.env['CONSOLE_PUBLIC_URL']?.trim() ||
    process.env['NEXT_PUBLIC_APP_URL']?.trim() ||
    `http://localhost:${webPort}/console`;

  const cleaned = raw.replace(/\/+$/, '');
  return cleaned.endsWith('/console') ? cleaned : `${cleaned}/console`;
}

function formatAlertUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatAlertRunway(months: number | null | undefined): string {
  if (months === null || months === undefined || !Number.isFinite(months)) {
    return 'N/A';
  }
  return `${months.toFixed(2)} mo`;
}

/**
 * Formats compact HTML alerts for state transitions without raw receipt ID walls.
 */
export function formatCompactTelegramAlert(payload: CompactTelegramAlertPayload): string {
  const txLabel =
    payload.transactionIndex !== null && payload.transactionIndex !== undefined
      ? ` #${payload.transactionIndex}`
      : '';

  const titleByEvent: Record<VaultGuardAlertEvent, string> = {
    BREACH_STARTED: `VaultGuard Alert: Breach Started (${payload.policyStatus})`,
    PROPOSAL_DRAFTED: `VaultGuard Alert: Proposal Drafted${txLabel} (${payload.policyStatus})`,
    PROPOSAL_EXECUTED: `VaultGuard Alert: Proposal Executed${txLabel} (${payload.policyStatus})`,
    BREACH_CLEARED: `VaultGuard Alert: Breach Cleared (${payload.policyStatus})`,
  };

  const count = Math.max(0, Math.floor(payload.receiptCount ?? 0));
  const shortHash = payload.receiptBundleSha256?.trim()
    ? payload.receiptBundleSha256.trim().slice(0, 12)
    : 'none';
  const consoleHref = payload.consoleUrl?.trim() || getConsolePublicUrl();

  const links: string[] = [`<a href="${escapeTelegramHtml(consoleHref)}">Console</a>`];
  for (const item of payload.explorerLinks ?? []) {
    if (item.url && item.label) {
      links.push(`<a href="${escapeTelegramHtml(item.url)}">${escapeTelegramHtml(item.label)}</a>`);
    }
  }

  const lines: string[] = [`<b>${escapeTelegramHtml(titleByEvent[payload.event])}</b>`];

  if (payload.assetSymbol || payload.trancheLabel || payload.memoTag) {
    const parts = [
      payload.assetSymbol ? escapeTelegramHtml(payload.assetSymbol) : '',
      payload.trancheLabel ? escapeTelegramHtml(payload.trancheLabel) : '',
    ].filter(Boolean);
    const memoSegment = payload.memoTag ? ` | <code>${escapeTelegramHtml(payload.memoTag)}</code>` : '';
    lines.push(`• <b>Proposal:</b> ${parts.join(' ') || 'Tranche Rebalance'}${memoSegment}`);
  } else if (payload.detail) {
    lines.push(`• <b>Detail:</b> ${escapeTelegramHtml(payload.detail)}`);
  }

  lines.push(
    `• <b>Status:</b> ${escapeTelegramHtml(payload.policyStatus)} | <b>Paper vs. Realizable:</b> ${formatAlertUsd(payload.paperTotalUsd)} vs. ${formatAlertUsd(payload.realizableTotalUsd)}`,
  );
  lines.push(
    `• <b>Stable Runway:</b> ${formatAlertRunway(payload.stableRunwayMonths)} | <b>Proof:</b> ${count} receipts, bundle <code>${escapeTelegramHtml(shortHash)}</code>`,
  );
  lines.push(`• <b>Links:</b> ${links.join(' · ')}`);
  lines.push('<i>Powered by <a href="https://www.coingecko.com/en/api">CoinGecko API</a></i>');

  return truncateTelegramMessage(lines.join('\n'));
}
