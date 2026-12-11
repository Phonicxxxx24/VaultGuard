import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemHealthReport } from '@vaultguard/core';

const mockState = vi.hoisted(() => ({
  checkSystemHealthMock: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    checkSystemHealth: mockState.checkSystemHealthMock,
  };
});

import { findWorkspaceRootDir } from '@vaultguard/core';
import { GET as healthGet } from '@/app/api/health/route';
import { POST as operatorPost } from '@/app/api/operator/route';
import { getWebIpRateLimiter } from '@/lib/rateLimit';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-web-p6-'));
  tempDirs.push(dir);
  return dir;
}

describe('Part 6 Web Health & Railway Config (F1, F3, R4)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    getWebIpRateLimiter().reset();
    const okReport: SystemHealthReport = {
      status: 'ok',
      service: 'vaultguard-web',
      version: '0.1.0',
      uptimeSeconds: 42,
      storeWritable: true,
      coinGeckoReachable: true,
      rpcReachable: true,
      timestampUtc: '2026-12-09T12:00:00.000Z',
      checks: {
        store: { ok: true },
        coinGecko: { ok: true, cached: false },
        rpc: { ok: true, mode: 'mainnet', slot: 100_000, cached: false },
      },
    };
    mockState.checkSystemHealthMock.mockResolvedValue(okReport);
  });

  afterEach(() => {
    mockState.checkSystemHealthMock.mockReset();
    process.env = { ...savedEnv };
    getWebIpRateLimiter().reset();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('F1: GET /api/health returns 200 with required probe fields and 503 when store is unhealthy or strict=true while degraded', async () => {
    const cgSecret = ['CG', 'WebHealth', 'Secret99887766'].join('-');
    process.env['COINGECKO_PRO_API_KEY'] = cgSecret;

    const okRes = await healthGet(new Request('http://localhost:3000/api/health'));
    expect(okRes.status).toBe(200);
    const okText = await okRes.text();
    expect(okText).not.toContain(cgSecret);
    const okJson = JSON.parse(okText) as SystemHealthReport;
    expect(okJson.status).toBe('ok');
    expect(okJson.version).toBe('0.1.0');
    expect(okJson.uptimeSeconds).toBe(42);
    expect(okJson.storeWritable).toBe(true);
    expect(okJson.coinGeckoReachable).toBe(true);
    expect(okJson.rpcReachable).toBe(true);

    mockState.checkSystemHealthMock.mockResolvedValueOnce({
      ...okJson,
      status: 'degraded',
      coinGeckoReachable: false,
      checks: {
        ...okJson.checks,
        coinGecko: { ok: false, cached: false, error: 'CoinGecko authentication failed (401)' },
      },
    });
    const strictRes = await healthGet(new Request('http://localhost:3000/api/health?strict=true'));
    expect(strictRes.status).toBe(503);

    mockState.checkSystemHealthMock.mockResolvedValueOnce({
      ...okJson,
      status: 'unhealthy',
      storeWritable: false,
      checks: {
        ...okJson.checks,
        store: { ok: false, error: 'EACCES' },
      },
    });
    const storeFailRes = await healthGet(new Request('http://localhost:3000/api/health'));
    expect(storeFailRes.status).toBe(503);
  });

  it('Part 6b: GET /api/health?lite=1 returns only process status/version/uptime without running dependency checks', async () => {
    const liteRes = await healthGet(new Request('http://localhost:3000/api/health?lite=1'));
    expect(liteRes.status).toBe(200);
    expect(mockState.checkSystemHealthMock).not.toHaveBeenCalled();
    const liteJson = (await liteRes.json()) as Record<string, unknown>;
    expect(Object.keys(liteJson).sort()).toEqual(['status', 'uptimeSeconds', 'version']);
    expect(liteJson['status']).toBe('ok');
    expect(typeof liteJson['version']).toBe('string');
    expect(typeof liteJson['uptimeSeconds']).toBe('number');
  });

  it('F3 / Part 6b: accepts both DEMO_TOKEN and DEMO_ACTION_TOKEN (either) in PUBLIC_ACTIONS=readonly', async () => {
    const legacyAliasToken = ['rail', 'action', 'token', 'p6'].join('-');
    const standardToken = ['rail', 'demo', 'token', 'p6b'].join('-');
    process.env['PUBLIC_ACTIONS'] = 'readonly';
    process.env['DATA_DIR'] = makeTempDir();
    delete process.env['OPERATOR_TOKEN'];
    delete process.env['MCP_DEMO_TOKEN'];

    // 1. DEMO_ACTION_TOKEN alone unlocks cleanly
    process.env['DEMO_ACTION_TOKEN'] = legacyAliasToken;
    delete process.env['DEMO_TOKEN'];

    const deniedRes = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: { 'x-demo-token': 'wrong-token' },
      }),
    );
    expect(deniedRes.status).toBe(403);

    const aliasAllowedRes = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: { 'x-demo-token': legacyAliasToken },
      }),
    );
    expect(aliasAllowedRes.status).toBe(200);
    expect(((await aliasAllowedRes.json()) as { unlocked: boolean }).unlocked).toBe(true);

    // 2. DEMO_TOKEN alone unlocks cleanly
    delete process.env['DEMO_ACTION_TOKEN'];
    process.env['DEMO_TOKEN'] = standardToken;

    const demoOnlyRes = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: { 'x-demo-token': standardToken },
      }),
    );
    expect(demoOnlyRes.status).toBe(200);
    expect(((await demoOnlyRes.json()) as { unlocked: boolean }).unlocked).toBe(true);

    // 3. When both are set, either token is accepted
    process.env['DEMO_ACTION_TOKEN'] = legacyAliasToken;
    process.env['DEMO_TOKEN'] = standardToken;

    const bothAliasRes = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: { 'x-demo-token': legacyAliasToken },
      }),
    );
    expect(bothAliasRes.status).toBe(200);
    expect(((await bothAliasRes.json()) as { unlocked: boolean }).unlocked).toBe(true);

    const bothDemoRes = await operatorPost(
      new Request('http://localhost:3000/api/operator', {
        method: 'POST',
        headers: { 'x-demo-token': standardToken },
      }),
    );
    expect(bothDemoRes.status).toBe(200);
    expect(((await bothDemoRes.json()) as { unlocked: boolean }).unlocked).toBe(true);
  });

  it('R4 / Part 6b: keeps .nvmrc pinned, sets engines.node to >=20, and keeps .env.production.example values empty', () => {
    const repoRoot = findWorkspaceRootDir();
    const nvmrcPath = path.join(repoRoot, '.nvmrc');
    const pkgPath = path.join(repoRoot, 'package.json');
    const prodEnvPath = path.join(repoRoot, '.env.production.example');

    expect(fs.existsSync(nvmrcPath)).toBe(true);
    expect(fs.readFileSync(nvmrcPath, 'utf8').trim()).toMatch(/^24(\.|$)/);

    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      engines?: { node?: string };
      scripts?: Record<string, string>;
    };
    expect(pkg.engines?.node).toBe('>=20');
    expect(pkg.scripts?.['start:all']).toBeTruthy();
    expect(pkg.scripts?.['start:mcp']).toBeTruthy();

    expect(fs.existsSync(prodEnvPath)).toBe(true);
    const prodEnvRaw = fs.readFileSync(prodEnvPath, 'utf8');
    expect(prodEnvRaw).toContain('WEB_BASE_URL=');
    expect(prodEnvRaw).toContain('DEMO_TOKEN=');
    const prodLines = prodEnvRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    expect(prodLines.length).toBeGreaterThan(0);
    for (const line of prodLines) {
      const eqIdx = line.indexOf('=');
      expect(eqIdx).toBeGreaterThan(0);
      const value = line.slice(eqIdx + 1).trim();
      expect(value).toBe('');
    }
  });
});
