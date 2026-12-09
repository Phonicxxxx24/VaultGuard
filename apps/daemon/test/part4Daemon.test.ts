import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRunStore } from '@vaultguard/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processDaemonAlertTransitions, type DaemonAlertRunSummary } from '../src/alerts';
import {
  acquireTelegramPollingLock,
  isTelegramPollingEnabled,
  processTelegramUpdate,
  releaseTelegramPollingLock,
  startTelegramBotPolling,
  type TelegramCommandDeps,
  type TelegramUpdate,
} from '../src/telegramBot';

function makeDaemonRunRecord(
  overrides: Partial<DaemonAlertRunSummary> = {},
): DaemonAlertRunSummary {
  return {
    runId: `run_${Math.random().toString(36).slice(2, 8)}`,
    timestampUtc: '2026-12-09T12:00:00.000Z',
    multisigPda: '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE',
    outcomeStatus: 'COMPLIANT',
    overallPolicyStatus: 'COMPLIANT',
    paperTotalUsd: 500_000,
    realizableTotalUsd: 495_000,
    liquidityHaircutUsd: 5_000,
    stableRunwayMonths: 8.5,
    proposal: null,
    receiptCount: 5,
    receiptBundleSha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    ...overrides,
  };
}

describe('Part 4 Daemon & Telegram Guardrails (C1, C2, C3, C4)', () => {
  const savedEnv = { ...process.env };
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-part4-daemon-'));
    process.env['DATA_DIR'] = tempDir;
    delete process.env['TELEGRAM_ALLOWED_CHAT_IDS'];
    delete process.env['TELEGRAM_POLLING_ENABLED'];
    delete process.env['TELEGRAM_BOT_TOKEN'];
    delete process.env['TELEGRAM_CHAT_ID'];
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('C1 & C2: persists alert state in RunStore, alerts ONLY on transitions (never on SKIPPED_COOLDOWN or repeats), and formats compact messages', async () => {
    const sentMessages: string[] = [];
    const sendStub = async (msg: string) => {
      sentMessages.push(msg);
      return { sent: true, messageId: sentMessages.length };
    };

    const store1 = createRunStore({ dataDir: tempDir });

    // 1. Initial COMPLIANT -> no alert
    const r1 = await processDaemonAlertTransitions({
      runStore: store1,
      record: makeDaemonRunRecord({ outcomeStatus: 'COMPLIANT', overallPolicyStatus: 'COMPLIANT' }),
      sendAlertFn: sendStub,
    });
    expect(r1.emittedEvents).toEqual([]);
    expect(sentMessages).toHaveLength(0);

    // 2. Repeat COMPLIANT -> no alert
    const r2 = await processDaemonAlertTransitions({
      runStore: store1,
      record: makeDaemonRunRecord({ outcomeStatus: 'COMPLIANT', overallPolicyStatus: 'COMPLIANT' }),
      sendAlertFn: sendStub,
    });
    expect(r2.emittedEvents).toEqual([]);

    // 3. Breach triggers PROPOSAL_DRAFTED #7 -> 1 compact alert
    const r3 = await processDaemonAlertTransitions({
      runStore: new RunStoreReopen(tempDir).store,
      record: makeDaemonRunRecord({
        outcomeStatus: 'PROPOSED',
        overallPolicyStatus: 'BREACH',
        stableRunwayMonths: 4.0,
        paperTotalUsd: 450_000,
        realizableTotalUsd: 380_000,
        proposal: {
          transactionIndex: 7,
          proposalPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
          vaultTxSignature: '5xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin111111111111111111111111',
          proposalSignature: '4xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin111111111111111111111111',
          memoTag: 'VG|T1/6|RECEIPT:0123456789abcdef',
        },
      }),
      sendAlertFn: sendStub,
    });
    expect(r3.emittedEvents).toEqual(['PROPOSAL_DRAFTED']);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('5 receipts, bundle <code>0123456789ab</code>');
    expect(sentMessages[0]).toContain('4.00 mo');
    expect(sentMessages[0]).toContain('$450,000.00 vs. $380,000.00');
    expect(sentMessages[0]).toContain('Console');
    expect(sentMessages[0]).toContain('Proposal PDA');

    // 4. Subsequent SKIPPED_COOLDOWN -> MUST NOT alert
    const store2 = createRunStore({ dataDir: tempDir });
    const r4 = await processDaemonAlertTransitions({
      runStore: store2,
      record: makeDaemonRunRecord({
        outcomeStatus: 'SKIPPED_COOLDOWN',
        overallPolicyStatus: 'BREACH',
      }),
      sendAlertFn: sendStub,
    });
    expect(r4.emittedEvents).toEqual([]);
    expect(sentMessages).toHaveLength(1);

    // 5. Repeat SKIPPED_COOLDOWN or BLOCKED while already in active breach -> MUST NOT alert
    const r5 = await processDaemonAlertTransitions({
      runStore: store2,
      record: makeDaemonRunRecord({
        outcomeStatus: 'BLOCKED',
        overallPolicyStatus: 'BLOCKED',
      }),
      sendAlertFn: sendStub,
    });
    expect(r5.emittedEvents).toEqual([]);
    expect(sentMessages).toHaveLength(1);

    // 6. Proposal #7 executed + returns to COMPLIANT -> PROPOSAL_EXECUTED + BREACH_CLEARED
    const r6 = await processDaemonAlertTransitions({
      runStore: createRunStore({ dataDir: tempDir }),
      record: makeDaemonRunRecord({
        outcomeStatus: 'COMPLIANT',
        overallPolicyStatus: 'COMPLIANT',
        stableRunwayMonths: 7.2,
      }),
      executedProposals: [
        {
          transactionIndex: 7,
          proposalPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
        },
      ],
      sendAlertFn: sendStub,
    });
    expect(r6.emittedEvents).toEqual(['PROPOSAL_EXECUTED', 'BREACH_CLEARED']);
    expect(sentMessages).toHaveLength(3);

    // 7. Repeat COMPLIANT with same executed proposal #7 -> zero new alerts
    const r7 = await processDaemonAlertTransitions({
      runStore: createRunStore({ dataDir: tempDir }),
      record: makeDaemonRunRecord({
        outcomeStatus: 'COMPLIANT',
        overallPolicyStatus: 'COMPLIANT',
      }),
      executedProposals: [
        {
          transactionIndex: 7,
          proposalPda: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
        },
      ],
      sendAlertFn: sendStub,
    });
    expect(r7.emittedEvents).toEqual([]);
    expect(sentMessages).toHaveLength(3);

    // 8. Fresh BREACH_STARTED (BLOCKED when previously compliant) + transient UNAVAILABLE does not reset breach
    const r8 = await processDaemonAlertTransitions({
      runStore: store2,
      record: makeDaemonRunRecord({
        outcomeStatus: 'BLOCKED',
        overallPolicyStatus: 'BREACH',
      }),
      sendAlertFn: sendStub,
    });
    expect(r8.emittedEvents).toEqual(['BREACH_STARTED']);
    expect(r8.state.inActiveBreach).toBe(true);

    const r9 = await processDaemonAlertTransitions({
      runStore: store2,
      record: makeDaemonRunRecord({
        outcomeStatus: 'UNAVAILABLE',
        overallPolicyStatus: null,
      }),
      sendAlertFn: sendStub,
    });
    expect(r9.emittedEvents).toEqual([]);
    expect(r9.state.inActiveBreach).toBe(true);
  });

  it('C3: enforces TELEGRAM_ALLOWED_CHAT_IDS strictly across all commands', async () => {
    process.env['TELEGRAM_ALLOWED_CHAT_IDS'] = '111001, 222002';
    process.env['TELEGRAM_CHAT_ID'] = '999999'; // Must NOT bypass explicit allowlist

    const replies: Array<{ chatId: string | number; text: string }> = [];
    const deps: TelegramCommandDeps = {
      workspaceRoot: tempDir,
      evaluateFn: async () => ({
        status: 'UNAVAILABLE',
        mode: 'devnet',
        endpoint: 'test.stub',
        reason: 'stub unavailable',
        retryAfterMs: 1000,
        receipts: [],
        traceSteps: [],
      }),
      listProposalsFn: async () => [],
      getAgentMaskFn: async () => ({ mask: 1, label: 'Mask: 1' }),
      readRunsFn: () => [],
    };

    const makeUpdate = (chatId: number | string, text: string): TelegramUpdate => ({
      update_id: 1,
      message: {
        message_id: 10,
        chat: { id: chatId, type: 'private' },
        text,
      },
    });

    // Allowed chat IDs work for every command
    for (const cmd of ['/help', '/status', '/proposals', '/tranches', '/news']) {
      const ok1 = await processTelegramUpdate(
        makeUpdate(111001, cmd),
        undefined,
        deps,
        async (chatId, text) => {
          replies.push({ chatId, text });
        },
      );
      expect(ok1.handled).toBe(true);
    }

    const ok2 = await processTelegramUpdate(
      makeUpdate('222002', '/status@vaultguard_bot'),
      undefined,
      deps,
      async (chatId, text) => {
        replies.push({ chatId, text });
      },
    );
    expect(ok2.handled).toBe(true);
    expect(replies).toHaveLength(6);
    expect(replies[5]?.chatId).toBe('222002');
    // Verify /status footer has compact proof, not receipt ID wall
    expect(replies[1]?.text).toContain('0 receipts, bundle');

    // Unauthorized chats (even TELEGRAM_CHAT_ID when not in TELEGRAM_ALLOWED_CHAT_IDS) are dropped
    for (const badChatId of ['999999', 888888, '-100123456']) {
      const blocked = await processTelegramUpdate(
        makeUpdate(badChatId, '/help'),
        undefined,
        deps,
        async (chatId, text) => {
          replies.push({ chatId, text });
        },
      );
      expect(blocked.handled).toBe(false);
      expect(blocked.reason).toBe('UNAUTHORIZED_CHAT');
    }

    // Empty allowlist rejects all commands
    process.env['TELEGRAM_ALLOWED_CHAT_IDS'] = '';
    const emptyAllowlist = await processTelegramUpdate(
      makeUpdate(111001, '/status'),
      undefined,
      deps,
      async (chatId, text) => {
        replies.push({ chatId, text });
      },
    );
    expect(emptyAllowlist.handled).toBe(false);
    expect(emptyAllowlist.reason).toBe('NO_ALLOWED_CHAT_IDS');
    expect(replies).toHaveLength(6);
  });

  it('C4: enforces TELEGRAM_POLLING_ENABLED, PID+timestamp lockfile stale recovery, and fail-fast on 409 conflict', async () => {
    const fakeToken = ['812345678', 'TESTPOLLTOKEN1234567890123456789012'].join(':');
    process.env['TELEGRAM_BOT_TOKEN'] = fakeToken;
    process.env['TELEGRAM_ALLOWED_CHAT_IDS'] = '111001';

    // 1. Disabled via TELEGRAM_POLLING_ENABLED=false
    process.env['TELEGRAM_POLLING_ENABLED'] = 'false';
    expect(isTelegramPollingEnabled()).toBe(false);
    expect(startTelegramBotPolling({ workspaceRoot: tempDir, dataDir: tempDir })).toBeNull();

    // 2. Enabled -> live PID lock prevents duplicate lock acquisition
    process.env['TELEGRAM_POLLING_ENABLED'] = 'true';
    expect(isTelegramPollingEnabled()).toBe(true);

    const lock1 = acquireTelegramPollingLock({
      workspaceRoot: tempDir,
      dataDir: tempDir,
      token: fakeToken,
      staleMs: 60_000,
    });
    expect(lock1.acquired).toBe(true);
    expect(fs.existsSync(lock1.lockPath)).toBe(true);

    const lock2 = acquireTelegramPollingLock({
      workspaceRoot: tempDir,
      dataDir: tempDir,
      token: fakeToken,
      staleMs: 60_000,
    });
    expect(lock2.acquired).toBe(false);
    expect(lock2.holderPid).toBe(process.pid);
    expect(lock2.reason).toBe('DUPLICATE_POLLER_LOCK_HELD');
    releaseTelegramPollingLock(lock1.lockPath);

    // 3. Stale lockfile (dead PID + expired timestamp) is recovered automatically
    fs.writeFileSync(
      lock1.lockPath,
      JSON.stringify({
        pid: 999999,
        createdAtMs: Date.now() - 300_000,
        createdAtUtc: '2020-01-01T00:00:00.000Z',
        updatedAtMs: Date.now() - 300_000,
        updatedAtUtc: '2020-01-01T00:00:00.000Z',
        tokenFingerprint: 'stale',
      }),
      'utf8',
    );
    const recovered = acquireTelegramPollingLock({
      workspaceRoot: tempDir,
      dataDir: tempDir,
      token: fakeToken,
      staleMs: 60_000,
    });
    expect(recovered.acquired).toBe(true);
    expect(recovered.recoveredStale).toBe(true);
    releaseTelegramPollingLock(recovered.lockPath);

    // 4. 409 Conflict fails fast (1 fetch call, breaks out immediately, removes lockfile)
    let fetchCalls = 0;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const poller = startTelegramBotPolling({
      workspaceRoot: tempDir,
      dataDir: tempDir,
      fetchFn: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 409,
            description: 'Conflict: terminated by other getUpdates request',
          }),
          { status: 409 },
        );
      },
    });
    expect(poller).not.toBeNull();

    // Give async loop one tick to receive 409 and release lock
    for (let i = 0; i < 20 && fs.existsSync(poller!.lockPath); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(fetchCalls).toBe(1);
    expect(fs.existsSync(poller!.lockPath)).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FAIL-FAST 409 CONFLICT'));
  });
});

class RunStoreReopen {
  public readonly store;
  constructor(dataDir: string) {
    this.store = createRunStore({ dataDir });
  }
}
