import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  proposeRebalanceIfBreachedMock: vi.fn(),
  fetchSquadsMultisigAccountMock: vi.fn(),
  checkSystemHealthMock: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    proposeRebalanceIfBreached: mockState.proposeRebalanceIfBreachedMock,
    fetchSquadsMultisigAccount: mockState.fetchSquadsMultisigAccountMock,
    checkSystemHealth: mockState.checkSystemHealthMock,
  };
});

import { createMcpHttpApp, resolveMcpPort } from '../src/index';

const cleanups: Array<() => Promise<void>> = [];
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-mcp-test-'));
  tempDirs.push(dir);
  return dir;
}

async function startTestMcpServer(options: {
  rateLimitMaxPerMin?: number;
  demoToken?: string;
  trustProxy?: boolean | number;
}) {
  const dataDir = createTempDir();
  const { app, closeAllSessions } = createMcpHttpApp({
    ...options,
    dataDir,
  });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  cleanups.push(async () => {
    await closeAllSessions();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  return { baseUrl, mcpUrl: `${baseUrl}/mcp` };
}

describe('Part 3 MCP Security & Guardrails (B4)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    mockState.checkSystemHealthMock.mockResolvedValue({
      status: 'ok',
      service: 'vaultguard-mcp-server',
      version: '0.1.0',
      uptimeSeconds: 12,
      storeWritable: true,
      coinGeckoReachable: true,
      rpcReachable: true,
      timestampUtc: '2026-12-09T12:00:00.000Z',
      checks: {
        store: { ok: true },
        coinGecko: { ok: true, cached: false },
        rpc: { ok: true, mode: 'devnet', slot: 123456, cached: false },
      },
    });
  });

  afterEach(async () => {
    mockState.proposeRebalanceIfBreachedMock.mockReset();
    mockState.fetchSquadsMultisigAccountMock.mockReset();
    mockState.checkSystemHealthMock.mockReset();
    process.env = { ...savedEnv };
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('B4: requires Bearer MCP_DEMO_TOKEN when set and permits valid token', async () => {
    const expectedToken = 'mcp-test-token-part3';
    const { baseUrl, mcpUrl } = await startTestMcpServer({
      demoToken: expectedToken,
      rateLimitMaxPerMin: 50,
    });

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      authEnabled: boolean;
      version: string;
      uptimeSeconds: number;
      storeWritable: boolean;
      coinGeckoReachable: boolean;
      rpcReachable: boolean;
    };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.authEnabled).toBe(true);
    expect(healthJson.storeWritable).toBe(true);
    expect(healthJson.coinGeckoReachable).toBe(true);
    expect(healthJson.rpcReachable).toBe(true);
    expect(typeof healthJson.version).toBe('string');
    expect(typeof healthJson.uptimeSeconds).toBe('number');

    const apiHealthRes = await fetch(`${baseUrl}/api/health`);
    expect(apiHealthRes.status).toBe(200);
    const apiHealthText = await apiHealthRes.text();
    expect(apiHealthText).not.toContain(expectedToken);
    const apiHealthJson = JSON.parse(apiHealthText) as typeof healthJson;
    expect(apiHealthJson.status).toBe('ok');
    expect(apiHealthJson.storeWritable).toBe(true);
    expect(apiHealthJson.coinGeckoReachable).toBe(true);
    expect(apiHealthJson.rpcReachable).toBe(true);

    const noAuthRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(noAuthRes.status).toBe(401);

    const wrongAuthRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer wrong-token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(wrongAuthRes.status).toBe(401);

    const client = new Client({ name: 'part3-mcp-auth-test', version: '0.1.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${expectedToken}`,
        },
      },
    });
    await client.connect(transport);
    cleanups.push(async () => {
      await transport.close();
      await client.close();
    });

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toEqual([
      'evaluate_treasury_policy',
      'simulate_liquidity_tranches',
      'draft_squads_rebalance_proposal',
      'verify_agent_guardrail',
      'list_squads_proposals',
      'get_agent_activity',
    ]);
    // Confirm no raw CoinGecko passthrough tool exists
    expect(names.some((n) => /coingecko|raw|proxy|fetch_url/i.test(n))).toBe(false);
  });

  it('B4: forces dryRun=true on remote draft & guardrail tools without valid bearer token', async () => {
    const multisigKey = Keypair.generate().publicKey.toBase58();
    const agentKeypair = Keypair.generate();
    process.env['SQUADS_DEVNET_MULTISIG_PDA'] = multisigKey;
    process.env['AGENT_PROPOSER_SECRET_KEY'] = bs58.encode(agentKeypair.secretKey);

    mockState.proposeRebalanceIfBreachedMock.mockResolvedValue({
      status: 'SKIPPED',
      reason: 'DRY_RUN',
      selectedPlan: null,
      evaluation: {
        evaluatedAtUtc: '2026-12-09T12:00:00.000Z',
        mode: 'devnet',
        multisigPda: multisigKey,
        vaultPda: Keypair.generate().publicKey.toBase58(),
        policy: {
          minStableRunwayMonths: 6,
          maxSingleVolatileWeight: 0.35,
          maxImpactPerTranche: 0.015,
          maxDailyVolumeShare: 0.05,
          minPoolLiquidityUsd: 50_000,
        },
        valuation: {
          assets: [],
          totalPaperUsd: 100,
          totalRealizableUsd: 100,
          totalLiquidityHaircutUsd: 0,
          stablePaperUsd: 100,
          stableRealizableUsd: 100,
          volatilePaperUsd: 0,
          volatileRealizableUsd: 0,
          stableRunwayMonths: 10,
          paperRunwayMonths: 10,
          monthlyBurnUsd: 10,
        },
        policyEvaluation: { overallStatus: 'COMPLIANT', rules: [], trimAllocations: [] },
        trancheSummary: {
          plans: [],
          totalTargetTrimUsd: 0,
          totalNaiveSlippageUsd: 0,
          totalTranchedSlippageUsd: 0,
          totalSlippageSavedUsd: 0,
          hasBlockedPlan: false,
        },
        brief: {
          headline: 'DRY_RUN',
          summary: 'Dry run',
          bulletPoints: [],
          citedReceiptIds: ['rcpt_dry'],
          receiptBundleSha256: 'a'.repeat(64),
        },
        receipts: [
          {
            id: 'rcpt_dry',
            endpoint: 'test.stub',
            params: {},
            fetchedAtUtc: '2026-12-09T12:00:00.000Z',
            summaryValue: 'ok',
            sha256: 'b'.repeat(64),
          },
        ],
      },
      traceSteps: [],
    });

    mockState.fetchSquadsMultisigAccountMock.mockResolvedValue({
      threshold: 2,
      members: [
        {
          key: agentKeypair.publicKey,
          permissions: { mask: 1 },
        },
      ],
    });

    const { mcpUrl } = await startTestMcpServer({
      demoToken: '',
      rateLimitMaxPerMin: 50,
    });

    const client = new Client({ name: 'part3-mcp-dryrun-test', version: '0.1.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl));
    await client.connect(transport);
    cleanups.push(async () => {
      await transport.close();
      await client.close();
    });

    // Request dryRun=false remotely without bearer token -> must still force dryRun=true
    const draftRes = await client.callTool({
      name: 'draft_squads_rebalance_proposal',
      arguments: { assetSymbol: 'BONK', dryRun: false },
    });
    expect(mockState.proposeRebalanceIfBreachedMock).toHaveBeenCalledWith({
      mode: 'devnet',
      assetSymbol: 'BONK',
      dryRun: true,
    });
    const draftPayload = draftRes.structuredContent as Record<string, unknown>;
    expect(draftPayload['dryRun']).toBe(true);
    expect(draftPayload['forcedDryRun']).toBe(true);

    const guardRes = await client.callTool({
      name: 'verify_agent_guardrail',
      arguments: { transactionIndex: 1, dryRun: false },
    });
    const guardPayload = guardRes.structuredContent as Record<string, unknown>;
    expect(guardPayload['status']).toBe('DRY_RUN');
    expect(guardPayload['dryRun']).toBe(true);
    expect(guardPayload['forcedDryRun']).toBe(true);
  });

  it('B4: enforces per-IP rate limiting behind trusted proxy without allowing leftmost X-Forwarded-For spoofing', async () => {
    const { mcpUrl } = await startTestMcpServer({
      rateLimitMaxPerMin: 2,
      trustProxy: 1,
    });

    const makeCall = (xff: string) =>
      fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'X-Forwarded-For': xff,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'non_init_ping', params: {} }),
      });

    // Attacker varies leftmost XFF while rightmost proxy-appended IP stays 203.0.113.42
    const r1 = await makeCall('1.1.1.1, 203.0.113.42');
    const r2 = await makeCall('2.2.2.2, 203.0.113.42');
    const r3 = await makeCall('3.3.3.3, 203.0.113.42');
    expect(r1.status).not.toBe(429);
    expect(r2.status).not.toBe(429);
    expect(r3.status).toBe(429);
    expect(r3.headers.get('retry-after')).toBeTruthy();

    // Separate real client IP behind proxy is still allowed
    const rOtherIp = await makeCall('3.3.3.3, 203.0.113.99');
    expect(rOtherIp.status).not.toBe(429);
  });

  it('Port precedence: reads PORT first, then MCP_PORT, then defaults to 4001', () => {
    delete process.env['PORT'];
    delete process.env['MCP_PORT'];
    expect(resolveMcpPort()).toBe(4001);

    process.env['MCP_PORT'] = '4222';
    expect(resolveMcpPort()).toBe(4222);

    process.env['PORT'] = '4999';
    expect(resolveMcpPort()).toBe(4999);
    expect(resolveMcpPort(5111)).toBe(5111);
  });
});
