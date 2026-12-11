import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Connection } from '@solana/web3.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEALTH_PROBE_CACHE_TTL_MS,
  checkSystemHealth,
  clearHealthProbeCache,
  createRunStore,
  getProcessHealthLite,
  resolveDataDir,
  setCoinGeckoClientOverride,
} from '../src/index';

const tempDirs: string[] = [];
const savedEnv = { ...process.env };

function makeTempDir(prefix = 'vaultguard-part6-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Part 6 Health & Railway Readiness (F1, R3)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setCoinGeckoClientOverride(null);
    clearHealthProbeCache();
    process.env = { ...savedEnv };
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('F1: checkSystemHealth reports version, uptime, storeWritable, coinGeckoReachable, rpcReachable', async () => {
    const dataDir = makeTempDir();
    process.env['DATA_DIR'] = dataDir;
    delete process.env['SQUADS_DEVNET_MULTISIG_PDA'];

    const pingGet = vi.fn().mockResolvedValue({ gecko_says: '(V3) To the Moon!' });
    setCoinGeckoClientOverride({ ping: { get: pingGet } } as never);
    vi.spyOn(Connection.prototype, 'getSlot').mockResolvedValue(321_654);

    const report = await checkSystemHealth({
      service: 'vaultguard-test',
      dataDir,
      fresh: true,
    });

    expect(report.status).toBe('ok');
    expect(report.service).toBe('vaultguard-test');
    expect(typeof report.version).toBe('string');
    expect(report.version.length).toBeGreaterThan(0);
    expect(typeof report.uptimeSeconds).toBe('number');
    expect(report.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(report.storeWritable).toBe(true);
    expect(report.coinGeckoReachable).toBe(true);
    expect(report.rpcReachable).toBe(true);
    expect(report.checks.store.ok).toBe(true);
    expect(report.checks.coinGecko.ok).toBe(true);
    expect(report.checks.rpc.ok).toBe(true);
    expect(report.checks.rpc.slot).toBe(321_654);
    expect(pingGet).toHaveBeenCalledTimes(1);
  });

  it('F1: checkSystemHealth marks degraded and never leaks API keys or keyed RPC URLs on probe failure', async () => {
    const dataDir = makeTempDir();
    const fakeCgSecret = ['CG', 'Part6Secret', 'AbCdEfGh12345678'].join('-');
    const fakeRpcSecret = ['part6', 'helius', 'token', '987654'].join('');
    const fakeRpcHost = ['https://', 'devnet.helius-rpc.com/?', 'api-key=', fakeRpcSecret].join('');

    process.env['DATA_DIR'] = dataDir;
    process.env['COINGECKO_PRO_API_KEY'] = fakeCgSecret;
    process.env['SOLANA_RPC_URL'] = fakeRpcHost;
    process.env['SQUADS_DEVNET_MULTISIG_PDA'] = '7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE';

    setCoinGeckoClientOverride({
      ping: {
        get: vi
          .fn()
          .mockRejectedValue(new Error(`Upstream error with key=${fakeCgSecret}`)),
      },
    } as never);
    vi.spyOn(Connection.prototype, 'getSlot').mockRejectedValue(
      new Error(`429 failed against ${fakeRpcHost}`),
    );

    const report = await checkSystemHealth({
      service: 'vaultguard-test',
      dataDir,
      fresh: true,
    });

    expect(report.status).toBe('degraded');
    expect(report.storeWritable).toBe(true);
    expect(report.coinGeckoReachable).toBe(false);
    expect(report.rpcReachable).toBe(false);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(fakeCgSecret);
    expect(serialized).not.toContain(fakeRpcSecret);
    expect(serialized).not.toContain('api-key=');
  });

  it('R3: resolveDataDir defaults to ./data/runtime locally and RunStore auto-creates missing DATA_DIR', () => {
    const fakeWorkspace = makeTempDir('vaultguard-ws-');
    delete process.env['DATA_DIR'];

    const defaultDir = resolveDataDir({ workspaceRoot: fakeWorkspace });
    expect(defaultDir).toBe(path.join(fakeWorkspace, 'data', 'runtime'));

    const mountedVolumeDir = path.join(fakeWorkspace, 'mounted', 'data', 'nested');
    expect(fs.existsSync(mountedVolumeDir)).toBe(false);

    process.env['DATA_DIR'] = mountedVolumeDir;
    const store = createRunStore({ workspaceRoot: fakeWorkspace });
    expect(store.dataDir).toBe(path.resolve(mountedVolumeDir));

    store.ensureDir();
    expect(fs.existsSync(mountedVolumeDir)).toBe(true);

    store.writeAlertState({
      lastPolicyStatus: 'HEALTHY',
      lastOutcomeStatus: 'NO_ACTION',
      inActiveBreach: false,
      lastAlertEvent: null,
      lastAlertAtUtc: null,
      lastAlertProposalIndex: null,
      lastAlertExecutedIndex: null,
      updatedAtUtc: new Date().toISOString(),
    });
    expect(store.readAlertState()?.lastPolicyStatus).toBe('HEALTHY');
  });

  it('Part 6b: caches dependency checks for 45s in memory and returns process-only payload for getProcessHealthLite', async () => {
    expect(HEALTH_PROBE_CACHE_TTL_MS).toBe(45_000);

    const dataDir = makeTempDir('vaultguard-hc-cache-');
    process.env['DATA_DIR'] = dataDir;
    delete process.env['SQUADS_DEVNET_MULTISIG_PDA'];

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'));

    const pingGet = vi.fn().mockResolvedValue({ gecko_says: '(V3) To the Moon!' });
    setCoinGeckoClientOverride({ ping: { get: pingGet } } as never);
    const getSlotSpy = vi.spyOn(Connection.prototype, 'getSlot').mockResolvedValue(555_111);

    const first = await checkSystemHealth({
      service: 'vaultguard-test',
      dataDir,
    });
    expect(first.status).toBe('ok');
    expect(first.checks.store.cached).toBe(false);
    expect(first.checks.coinGecko.cached).toBe(false);
    expect(first.checks.rpc.cached).toBe(false);
    expect(pingGet).toHaveBeenCalledTimes(1);
    expect(getSlotSpy).toHaveBeenCalledTimes(1);

    // Within 45s: must serve cached probes without re-hitting CoinGecko or Solana RPC
    vi.advanceTimersByTime(44_999);
    const second = await checkSystemHealth({
      service: 'vaultguard-test',
      dataDir,
    });
    expect(second.checks.store.cached).toBe(true);
    expect(second.checks.coinGecko.cached).toBe(true);
    expect(second.checks.rpc.cached).toBe(true);
    expect(pingGet).toHaveBeenCalledTimes(1);
    expect(getSlotSpy).toHaveBeenCalledTimes(1);

    // Past 45s: cache expires and probes run again
    vi.advanceTimersByTime(2);
    const third = await checkSystemHealth({
      service: 'vaultguard-test',
      dataDir,
    });
    expect(third.checks.store.cached).toBe(false);
    expect(third.checks.coinGecko.cached).toBe(false);
    expect(third.checks.rpc.cached).toBe(false);
    expect(pingGet).toHaveBeenCalledTimes(2);
    expect(getSlotSpy).toHaveBeenCalledTimes(2);

    // Lite probe must not call dependency probes and returns only status/version/uptimeSeconds
    const lite = getProcessHealthLite();
    expect(Object.keys(lite).sort()).toEqual(['status', 'uptimeSeconds', 'version']);
    expect(lite.status).toBe('ok');
    expect(typeof lite.version).toBe('string');
    expect(typeof lite.uptimeSeconds).toBe('number');
    expect(pingGet).toHaveBeenCalledTimes(2);
    expect(getSlotSpy).toHaveBeenCalledTimes(2);
  });
});
