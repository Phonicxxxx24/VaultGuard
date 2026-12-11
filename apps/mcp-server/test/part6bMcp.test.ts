import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  evaluateTreasuryMock: vi.fn(),
  listSquadsProposalsMock: vi.fn(),
  checkSystemHealthMock: vi.fn(),
  readRunsSpy: vi.fn(),
}));

vi.mock('@vaultguard/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vaultguard/core')>();
  return {
    ...actual,
    evaluateTreasury: mockState.evaluateTreasuryMock,
    listSquadsProposals: mockState.listSquadsProposalsMock,
    checkSystemHealth: mockState.checkSystemHealthMock,
    createRunStore: (options?: Parameters<typeof actual.createRunStore>[0]) => {
      const realStore = actual.createRunStore(options);
      const origReadRuns = realStore.readRuns.bind(realStore);
      return Object.assign(realStore, {
        readRuns: (limit?: number) => {
          mockState.readRunsSpy(limit);
          return origReadRuns(limit);
        },
      });
    },
  };
});

import { createMcpHttpApp } from '../src/index';

const cleanups: Array<() => Promise<void>> = [];
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-part6b-mcp-'));
  tempDirs.push(dir);
  return dir;
}

async function startTestMcpServer(options: {
  dataDir: string;
  webBaseUrl?: string;
  fetchFn?: typeof globalThis.fetch;
}) {
  const { app, closeAllSessions } = createMcpHttpApp({
    dataDir: options.dataDir,
    webBaseUrl: options.webBaseUrl,
    fetchFn: options.fetchFn,
    rateLimitMaxPerMin: 50,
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

describe('Part 6b Railway Hardening — MCP WEB_BASE_URL & Health Lite', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    mockState.readRunsSpy.mockReset();
    mockState.checkSystemHealthMock.mockReset();
    mockState.listSquadsProposalsMock.mockResolvedValue([]);
    mockState.evaluateTreasuryMock.mockResolvedValue({
      status: 'UNAVAILABLE',
      endpoint: 'coingecko.simple.price',
      reason: 'stubbed in test',
      receipts: [],
      traceSteps: [],
    });
  });

  afterEach(async () => {
    process.env = { ...savedEnv };
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('fetches GET {WEB_BASE_URL}/api/runs without reading disk RunStore and returns typed UNAVAILABLE on failure', async () => {
    const dataDir = createTempDir();
    // Seed a local runs.jsonl file to prove MCP ignores disk when WEB_BASE_URL is set
    fs.writeFileSync(
      path.join(dataDir, 'runs.jsonl'),
      `${JSON.stringify({ runId: 'disk_run_should_not_be_read' })}\n`,
      'utf8',
    );
    process.env['DATA_DIR'] = dataDir;
    process.env['WEB_BASE_URL'] = 'https://vaultguard-web.example';
    delete process.env['MCP_DEMO_TOKEN'];
    delete process.env['SQUADS_DEVNET_MULTISIG_PDA'];

    const stubFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'OK',
            runs: [{ runId: 'web_api_run_42', outcomeStatus: 'COMPLIANT' }],
            totalCount: 99,
            logPath: 'DATA_DIR/runs.jsonl',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const { baseUrl, mcpUrl } = await startTestMcpServer({
      dataDir,
      fetchFn: stubFetch,
    });

    const liteRes = await fetch(`${baseUrl}/api/health?lite=1`);
    expect(liteRes.status).toBe(200);
    const liteJson = (await liteRes.json()) as Record<string, unknown>;
    expect(Object.keys(liteJson).sort()).toEqual(['status', 'uptimeSeconds', 'version']);
    expect(liteJson['status']).toBe('ok');
    expect(mockState.checkSystemHealthMock).not.toHaveBeenCalled();

    const client = new Client({ name: 'part6b-mcp-test', version: '0.1.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl));
    await client.connect(transport);
    cleanups.push(async () => {
      await transport.close();
      await client.close();
    });

    // 1. Success path uses WEB_BASE_URL /api/runs and never reads RunStore from disk
    const okCall = await client.callTool({
      name: 'get_agent_activity',
      arguments: { limit: 7 },
    });
    expect(okCall.isError).not.toBe(true);
    expect(stubFetch).toHaveBeenCalledTimes(1);
    expect(String(stubFetch.mock.calls[0]?.[0])).toBe(
      'https://vaultguard-web.example/api/runs?limit=7',
    );
    expect(mockState.readRunsSpy).not.toHaveBeenCalled();

    const okStructured = okCall.structuredContent as {
      runsSource: string;
      daemonRuns: Array<{ runId: string }>;
      totalDaemonRuns: number;
    };
    expect(okStructured.runsSource).toBe('web_api');
    expect(okStructured.totalDaemonRuns).toBe(99);
    expect(okStructured.daemonRuns.map((r) => r.runId)).toEqual(['web_api_run_42']);

    // 2. Failure path returns typed UNAVAILABLE without falling back to disk
    const failCall = await client.callTool({
      name: 'get_agent_activity',
      arguments: { limit: 5 },
    });
    expect(failCall.isError).toBe(true);
    expect(mockState.readRunsSpy).not.toHaveBeenCalled();
    const failStructured = failCall.structuredContent as {
      status: string;
      endpoint: string;
      daemonRuns: unknown[];
      error: string;
    };
    expect(failStructured.status).toBe('UNAVAILABLE');
    expect(failStructured.endpoint).toBe('web.api.runs');
    expect(failStructured.daemonRuns).toEqual([]);
    expect(failStructured.error).toContain('ECONNREFUSED');
  });

  it('falls back to RunStore only when WEB_BASE_URL is unset', async () => {
    const dataDir = createTempDir();
    fs.writeFileSync(
      path.join(dataDir, 'runs.jsonl'),
      `${JSON.stringify({ runId: 'disk_run_fallback_1', outcomeStatus: 'BREACH' })}\n`,
      'utf8',
    );
    process.env['DATA_DIR'] = dataDir;
    delete process.env['WEB_BASE_URL'];
    delete process.env['MCP_DEMO_TOKEN'];
    delete process.env['SQUADS_DEVNET_MULTISIG_PDA'];

    const stubFetch = vi.fn<typeof globalThis.fetch>();
    const { mcpUrl } = await startTestMcpServer({
      dataDir,
      fetchFn: stubFetch,
    });

    const client = new Client({ name: 'part6b-mcp-fallback', version: '0.1.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl));
    await client.connect(transport);
    cleanups.push(async () => {
      await transport.close();
      await client.close();
    });

    const res = await client.callTool({
      name: 'get_agent_activity',
      arguments: { limit: 5 },
    });
    expect(res.isError).not.toBe(true);
    expect(stubFetch).not.toHaveBeenCalled();
    expect(mockState.readRunsSpy).toHaveBeenCalledTimes(1);

    const structured = res.structuredContent as {
      runsSource: string;
      daemonRuns: Array<{ runId: string }>;
      totalDaemonRuns: number;
    };
    expect(structured.runsSource).toBe('run_store');
    expect(structured.totalDaemonRuns).toBe(1);
    expect(structured.daemonRuns.map((r) => r.runId)).toEqual(['disk_run_fallback_1']);
  });
});
