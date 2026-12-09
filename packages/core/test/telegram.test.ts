import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  escapeTelegramHtml,
  formatCompactTelegramAlert,
  isTelegramBotConfigured,
  sendTelegramAlert,
} from '../src/index';

describe('Telegram notifier (zero-dependency fetch)', () => {
  const originalToken = process.env['TELEGRAM_BOT_TOKEN'];
  const originalChatId = process.env['TELEGRAM_CHAT_ID'];

  beforeEach(() => {
    delete process.env['TELEGRAM_BOT_TOKEN'];
    delete process.env['TELEGRAM_CHAT_ID'];
  });

  afterEach(() => {
    if (originalToken !== undefined) {
      process.env['TELEGRAM_BOT_TOKEN'] = originalToken;
    } else {
      delete process.env['TELEGRAM_BOT_TOKEN'];
    }
    if (originalChatId !== undefined) {
      process.env['TELEGRAM_CHAT_ID'] = originalChatId;
    } else {
      delete process.env['TELEGRAM_CHAT_ID'];
    }
  });

  it('skips silently when TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset', async () => {
    expect(isTelegramBotConfigured()).toBe(false);
    let called = false;
    const result = await sendTelegramAlert('<b>Test</b>', {
      fetchFn: async () => {
        called = true;
        return new Response('{}', { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(result.sent).toBe(false);
    expect(result.skipped).toBe(true);
  });

  it('sends HTML message with disabled web page preview when configured', async () => {
    process.env['TELEGRAM_BOT_TOKEN'] = 'test-token-value';
    process.env['TELEGRAM_CHAT_ID'] = '123456789';
    expect(isTelegramBotConfigured()).toBe(true);

    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};

    const result = await sendTelegramAlert('<b>VaultGuard Alert</b> &amp; check', {
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
          status: 200,
        });
      },
    });

    expect(result.sent).toBe(true);
    expect(result.messageId).toBe(42);
    expect(capturedUrl).toBe('https://api.telegram.org/bottest-token-value/sendMessage');
    expect(capturedBody['chat_id']).toBe('123456789');
    expect(capturedBody['parse_mode']).toBe('HTML');
    expect(capturedBody['disable_web_page_preview']).toBe(true);
  });

  it('escapes HTML characters and fails gracefully on HTTP error', async () => {
    expect(escapeTelegramHtml('<script>A&B</script>')).toBe('&lt;script&gt;A&amp;B&lt;/script&gt;');

    process.env['TELEGRAM_BOT_TOKEN'] = 'test-token-value';
    process.env['TELEGRAM_CHAT_ID'] = '123456789';

    const result = await sendTelegramAlert('<b>Ping</b>', {
      fetchFn: async () =>
        new Response(JSON.stringify({ ok: false, description: 'Bad Request: chat not found' }), {
          status: 400,
        }),
    });

    expect(result.sent).toBe(false);
    expect(result.error).toContain('chat not found');
  });

  it('C2: formats compact transition alerts with status, paper vs realizable, runway, proof count+bundle, and console/Explorer links', () => {
    const html = formatCompactTelegramAlert({
      event: 'PROPOSAL_DRAFTED',
      policyStatus: 'BREACH',
      paperTotalUsd: 450_000,
      realizableTotalUsd: 380_000,
      stableRunwayMonths: 4.0,
      receiptCount: 9,
      receiptBundleSha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      transactionIndex: 11,
      assetSymbol: 'BONK',
      trancheLabel: 'Tranche 1/4 ($5,000.00)',
      memoTag: 'VG|T1/4|RECEIPT:abcdef0123456789',
      consoleUrl: 'https://demo.vaultguard.example/console',
      explorerLinks: [
        {
          label: 'Proposal PDA',
          url: 'https://explorer.solana.com/address/7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE?cluster=devnet',
        },
      ],
    });

    expect(html).toContain('Proposal Drafted #11 (BREACH)');
    expect(html).toContain('$450,000.00 vs. $380,000.00');
    expect(html).toContain('4.00 mo');
    expect(html).toContain('9 receipts, bundle <code>abcdef012345</code>');
    expect(html).toContain('https://demo.vaultguard.example/console');
    expect(html).toContain('https://explorer.solana.com/address/7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE?cluster=devnet');
    expect(html).toContain('https://www.coingecko.com/en/api');
    // Must not dump raw receipt IDs as a receipt wall
    expect(html).not.toContain('rcpt_');
  });
});
