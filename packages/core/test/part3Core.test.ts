import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Coingecko from '@coingecko/coingecko-typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearCoinGeckoCache,
  createRunStore,
  fetchSolanaMarketSnapshot,
  fetchSolanaTokenPrices,
  resolveDataDir,
  sanitizeRpcErrorText,
  scanTextForSecrets,
  setCoinGeckoClientOverride,
  withFileLockSync,
  type SecretFinding,
} from '../src/index';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Part 3 Core (B1 RunStore, B5 CoinGecko failure fallback, B6 secret hygiene)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    clearCoinGeckoCache();
    setCoinGeckoClientOverride(null);
  });

  afterEach(() => {
    clearCoinGeckoCache();
    setCoinGeckoClientOverride(null);
    process.env = { ...savedEnv };
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('B1: RunStore honors DATA_DIR, writes JSON/alert/session state atomically, and handles O_EXCL lockfiles', () => {
    const dataDir = createTempDir('vaultguard-runstore-');
    process.env['DATA_DIR'] = dataDir;

    expect(resolveDataDir()).toBe(path.resolve(dataDir));

    const store = createRunStore();
    store.appendRun({ runId: 'run_1', outcomeStatus: 'COMPLIANT', timestampUtc: '2026-12-09T01:00:00.000Z' });
    store.appendRun({ runId: 'run_2', outcomeStatus: 'PROPOSED', timestampUtc: '2026-12-09T02:00:00.000Z' });

    const { runs, totalCount, filePath } = store.readRuns(10);
    expect(filePath).toBe(path.join(path.resolve(dataDir), 'runs.jsonl'));
    expect(totalCount).toBe(2);
    // Newest-first order
    expect(runs.map((r) => r['runId'])).toEqual(['run_2', 'run_1']);

    const updatedAlert = store.updateAlertState((prev) => ({
      ...prev,
      lastPolicyStatus: 'BREACH',
      inActiveBreach: true,
      lastAlertProposalIndex: 7,
      updatedAtUtc: '2026-12-09T02:05:00.000Z',
    }));
    expect(updatedAlert.inActiveBreach).toBe(true);
    expect(store.readAlertState().lastAlertProposalIndex).toBe(7);

    store.upsertSession({
      sessionId: 'sess_live',
      kind: 'mcp',
      createdAtUtc: '2026-12-09T02:00:00.000Z',
      lastSeenAtUtc: '2026-12-09T02:00:00.000Z',
      expiresAtMs: Date.now() + 60_000,
    });
    store.upsertSession({
      sessionId: 'sess_expired',
      kind: 'mcp',
      createdAtUtc: '2026-12-09T00:00:00.000Z',
      lastSeenAtUtc: '2026-12-09T00:00:00.000Z',
      expiresAtMs: Date.now() - 10_000,
    });
    expect(store.getSession('sess_live')?.sessionId).toBe('sess_live');
    expect(store.getSession('sess_expired')).toBeNull();
    store.deleteSession('sess_live');
    expect(store.getSession('sess_live')).toBeNull();

    // Ensure atomic write leaves no leftover .tmp files
    const entries = fs.readdirSync(dataDir);
    expect(entries.some((name) => name.includes('.tmp.'))).toBe(false);
  });

  it('B1: withFileLockSync recovers from stale dead-PID lockfiles and handles concurrent writers', () => {
    const dataDir = createTempDir('vaultguard-lock-');
    const store = createRunStore({ dataDir, lockStaleMs: 1_000, lockTimeoutMs: 3_000 });
    const lockPath = `${store.runsPath}.lock`;
    store.ensureDir();

    // Dead PID (999999) + old timestamp should immediately trigger stale lock recovery
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 999999,
        createdAtMs: Date.now() - 60_000,
        createdAtUtc: '2020-01-01T00:00:00.000Z',
      }),
      'utf8',
    );

    const lockResult = withFileLockSync(
      lockPath,
      () => {
        store.appendRun({ runId: 'after_stale_recovery', outcomeStatus: 'COMPLIANT' });
        return 'ok';
      },
      { staleMs: 1_000, timeoutMs: 2_000 },
    );
    expect(lockResult).toBe('ok');
    expect(fs.existsSync(lockPath)).toBe(false);

    // Concurrent multi-writer simulation sharing the same DATA_DIR
    const writerA = createRunStore({ dataDir });
    const writerB = createRunStore({ dataDir });
    for (let i = 0; i < 8; i++) {
      writerA.appendRun({ runId: `A_${i}`, writer: 'daemon' });
      writerB.appendRun({ runId: `B_${i}`, writer: 'web' });
    }
    const { totalCount } = store.readRuns();
    expect(totalCount).toBe(17);
  });

  it('B5: returns UNAVAILABLE when CoinGecko key is missing or stubbed client returns 401/403', async () => {
    delete process.env['COINGECKO_PRO_API_KEY'];
    delete process.env['COINGECKO_DEMO_API_KEY'];
    process.env['COINGECKO_ENV'] = 'pro';

    const missingKeyRes = await fetchSolanaTokenPrices([
      'So11111111111111111111111111111111111111112',
    ]);
    expect(missingKeyRes.status).toBe('UNAVAILABLE');
    if (missingKeyRes.status === 'UNAVAILABLE') {
      expect(missingKeyRes.reason).toContain('Missing COINGECKO_PRO_API_KEY');
    }

    clearCoinGeckoCache();
    process.env['COINGECKO_PRO_API_KEY'] = ['CG', 'stubKeyForUnitTest12345'].join('-');

    const stubExpiredClient = {
      onchain: {
        simple: {
          networks: {
            tokenPrice: {
              getAddresses: async () => {
                throw new Coingecko.AuthenticationError(
                  401,
                  { error: 'API key expired' },
                  'API key expired',
                  new Headers(),
                );
              },
            },
          },
        },
      },
    } as unknown as Coingecko;

    setCoinGeckoClientOverride(stubExpiredClient);

    const expiredRes = await fetchSolanaMarketSnapshot([
      'So11111111111111111111111111111111111111112',
    ]);
    expect(expiredRes.status).toBe('UNAVAILABLE');
    if (expiredRes.status === 'UNAVAILABLE') {
      expect(expiredRes.reason).toMatch(/401|authentication failed/i);
    }

    // Even if spot price works, a 403 PermissionDenied on pools/info triggers UNAVAILABLE
    clearCoinGeckoCache();
    const stubPartialFailClient = {
      onchain: {
        simple: {
          networks: {
            tokenPrice: {
              getAddresses: async () => ({
                data: {
                  id: 'solana',
                  type: 'simple_token_price',
                  attributes: {
                    token_prices: {
                      So11111111111111111111111111111111111111112: '150.5',
                    },
                  },
                },
              }),
            },
          },
        },
        networks: {
          tokens: {
            pools: {
              get: async () => {
                throw new Coingecko.PermissionDeniedError(
                  403,
                  { error: 'Plan expired' },
                  'Forbidden',
                  new Headers(),
                );
              },
            },
            info: {
              get: async () => ({
                data: { attributes: { gt_score: 90, mint_authority: 'no' } },
              }),
            },
            getAddress: async () => ({
              data: { attributes: { gt_score: 90 } },
            }),
          },
        },
      },
    } as unknown as Coingecko;

    setCoinGeckoClientOverride(stubPartialFailClient);
    const partialRes = await fetchSolanaMarketSnapshot([
      'So11111111111111111111111111111111111111112',
    ]);
    expect(partialRes.status).toBe('UNAVAILABLE');
    if (partialRes.status === 'UNAVAILABLE') {
      expect(partialRes.reason).toMatch(/403|permission denied/i);
    }
  });

  it('B6: sanitizeRpcErrorText redacts RPC URLs and Telegram tokens, and check-secrets catches them', () => {
    const fakeRpcUrl = `https://mainnet.helius-rpc.com/?${['api', 'key=topSecretRpc9876'].join('-')}`;
    const fakeTelegram = ['812345678', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789'].join(':');
    process.env['SOLANA_RPC_URL'] = fakeRpcUrl;
    process.env['TELEGRAM_BOT_TOKEN'] = fakeTelegram;

    const scrubbed = sanitizeRpcErrorText(
      `Upstream failed calling ${fakeRpcUrl} with bot=${fakeTelegram}`,
    );
    expect(scrubbed).not.toContain('topSecretRpc9876');
    expect(scrubbed).not.toContain('mainnet.helius-rpc.com');
    expect(scrubbed).not.toContain(fakeTelegram);

    const findings: SecretFinding[] = [];
    const quicknodeUrl = `https://bold-sun.solana-mainnet.quiknode.pro/${'a1b2c3d4e5f6g7h8i9j0'}/`;
    const sampleSource = [
      `const badRpc = "${fakeRpcUrl}";`,
      `const badQuicknode = "${quicknodeUrl}";`,
      `const badBot = "${fakeTelegram}";`,
    ].join('\n');

    scanTextForSecrets('packages/core/src/dummy.ts', sampleSource, false, findings);
    const rules = new Set(findings.map((f) => f.rule));
    expect(rules.has('KEYED_RPC_URL')).toBe(true);
    expect(rules.has('HARDCODED_TELEGRAM_TOKEN')).toBe(true);
    expect(findings.filter((f) => f.rule === 'KEYED_RPC_URL').length).toBe(2);
  });
});
