import 'dotenv/config';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DataReceiptSchema } from '../packages/core/src/index';
import { startMcpHttpServer } from '../apps/mcp-server/src/index';

const EXPECTED_TOOLS = [
  'evaluate_treasury_policy',
  'simulate_liquidity_tranches',
  'draft_squads_rebalance_proposal',
  'verify_agent_guardrail',
  'list_squads_proposals',
  'get_agent_activity',
] as const;

const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

function parseStructuredPayload(res: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent as Record<string, unknown>;
  }
  const contentBlocks = Array.isArray(res.content) ? res.content : [];
  for (let i = contentBlocks.length - 1; i >= 0; i--) {
    const block = contentBlocks[i] as { type?: string; text?: string };
    if (block?.type === 'text' && typeof block.text === 'string') {
      try {
        return JSON.parse(block.text) as Record<string, unknown>;
      } catch {
        // Not a JSON block
      }
    }
  }
  throw new Error('MCP tool response contained no structured JSON payload.');
}

function validateReceipts(payload: Record<string, unknown>, label: string): void {
  const rawReceipts = payload['receipts'];
  if (!Array.isArray(rawReceipts) || rawReceipts.length === 0) {
    throw new Error(`${label} returned empty or missing receipts[].`);
  }
  for (const item of rawReceipts) {
    DataReceiptSchema.parse(item);
  }
  const attribution = payload['attribution'] as { url?: string } | undefined;
  if (!attribution?.url?.includes('coingecko.com')) {
    throw new Error(`${label} missing CoinGecko API attribution.`);
  }
}

async function main(): Promise<void> {
  const externalUrl = process.env['MCP_URL']?.trim();
  const startedServer = externalUrl ? null : await startMcpHttpServer(0);
  const baseUrl = externalUrl
    ? externalUrl.replace(/\/mcp\/?$/, '')
    : `http://localhost:${startedServer!.port}`;
  const mcpEndpoint = `${baseUrl}/mcp`;

  console.log(`=== VaultGuard MCP Smoke Test (${mcpEndpoint}) ===`);

  const client = new Client(
    { name: 'vaultguard-smoke-client', version: '0.1.0' },
    { capabilities: {} },
  );

  try {
    // 1. Check /health and /llms.txt
    const healthRes = await fetch(`${baseUrl}/health`);
    if (!healthRes.ok) {
      throw new Error(`GET /health failed with status ${healthRes.status}`);
    }
    const llmsRes = await fetch(`${baseUrl}/llms.txt`);
    if (!llmsRes.ok) {
      throw new Error(`GET /llms.txt failed with status ${llmsRes.status}`);
    }
    const llmsText = await llmsRes.text();
    for (const toolName of EXPECTED_TOOLS) {
      if (!llmsText.includes(toolName)) {
        throw new Error(`/llms.txt missing tool entry: ${toolName}`);
      }
    }
    console.log('GET /health & GET /llms.txt verified.');

    // 2. Connect via Streamable HTTP MCP transport
    const transport = new StreamableHTTPClientTransport(new URL(mcpEndpoint));
    await client.connect(transport);

    // 3. List all 5 registered tools & verify annotations
    const listed = await client.listTools();
    const toolNames = listed.tools.map((t) => t.name);
    console.log(`Listed ${toolNames.length} MCP tools: ${toolNames.join(', ')}`);

    for (const expected of EXPECTED_TOOLS) {
      if (!toolNames.includes(expected)) {
        throw new Error(`Missing expected MCP tool: ${expected}`);
      }
    }

    const readOnlyExpected = new Set([
      'evaluate_treasury_policy',
      'simulate_liquidity_tranches',
      'list_squads_proposals',
      'get_agent_activity',
    ]);
    for (const tool of listed.tools) {
      const expectedReadOnly = readOnlyExpected.has(tool.name);
      if (tool.annotations?.readOnlyHint !== expectedReadOnly) {
        throw new Error(
          `Tool ${tool.name} has readOnlyHint=${String(tool.annotations?.readOnlyHint)}, expected ${String(expectedReadOnly)}.`,
        );
      }
    }

    // 4. Call evaluate_treasury_policy
    const evalCall = await client.callTool({
      name: 'evaluate_treasury_policy',
      arguments: { mode: 'devnet' },
    });
    if (evalCall.isError) {
      throw new Error(`evaluate_treasury_policy returned error: ${JSON.stringify(evalCall.content)}`);
    }
    const evalPayload = parseStructuredPayload(evalCall);
    validateReceipts(evalPayload, 'evaluate_treasury_policy');
    const evalReceipts = evalPayload['receipts'] as Array<{ id: string; sha256: string }>;
    console.log(
      `evaluate_treasury_policy OK: receipts=${evalReceipts.length}, firstSha256=${evalReceipts[0]?.sha256}`,
    );

    // 4b. Verify receipt://{id} MCP resource template returns exact canonical JSON + SHA-256
    const firstReceipt = evalReceipts[0]!;
    const resourceRes = await client.readResource({
      uri: `receipt://${firstReceipt.id}`,
    });
    const resourceText = resourceRes.contents[0] && 'text' in resourceRes.contents[0]
      ? resourceRes.contents[0].text
      : '';
    if (!resourceText || !resourceText.includes(firstReceipt.sha256)) {
      throw new Error(`receipt://${firstReceipt.id} did not return matching SHA-256 evidence.`);
    }
    console.log(`receipt://${firstReceipt.id} MCP resource verified.`);

    // 5. Call simulate_liquidity_tranches
    const simCall = await client.callTool({
      name: 'simulate_liquidity_tranches',
      arguments: {
        tokenMint: JUP_MINT,
        sellUsd: 50_000,
      },
    });
    if (simCall.isError) {
      throw new Error(`simulate_liquidity_tranches returned error: ${JSON.stringify(simCall.content)}`);
    }
    const simPayload = parseStructuredPayload(simCall);
    validateReceipts(simPayload, 'simulate_liquidity_tranches');
    const simReceipts = simPayload['receipts'] as Array<{ id: string; sha256: string }>;
    const plan = simPayload['plan'] as {
      trancheCount: number;
      slippageSavedUsd: number;
      maxTrancheImpactPct: number;
    };
    console.log(
      `simulate_liquidity_tranches OK: tranches=${plan.trancheCount}, maxImpact=${plan.maxTrancheImpactPct.toFixed(2)}%, saved=$${plan.slippageSavedUsd.toFixed(2)}, receipts=${simReceipts.length}`,
    );

    // 6. Call get_agent_activity
    const activityCall = await client.callTool({
      name: 'get_agent_activity',
      arguments: { limit: 5 },
    });
    if (activityCall.isError) {
      throw new Error(`get_agent_activity returned error: ${JSON.stringify(activityCall.content)}`);
    }
    const activityPayload = parseStructuredPayload(activityCall);
    validateReceipts(activityPayload, 'get_agent_activity');
    console.log(
      `get_agent_activity OK: daemonRuns=${String((activityPayload['daemonRuns'] as unknown[])?.length ?? 0)}, proposals=${String((activityPayload['proposals'] as unknown[])?.length ?? 0)}`,
    );

    await transport.close();
  } finally {
    await client.close().catch(() => undefined);
    if (startedServer) {
      await startedServer.close();
    }
  }
}

main().catch((err) => {
  console.error('smoke-mcp FAILED:', err);
  process.exit(1);
});
