import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  checkSystemHealth,
  createRunStore,
  findWorkspaceRootDir,
  getProcessHealthLite,
} from '@vaultguard/core';
import dotenv from 'dotenv';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createVaultGuardMcpServer } from './tools';

dotenv.config({ path: path.join(findWorkspaceRootDir(), '.env') });

const LLMS_TXT_MANIFEST = `# VaultGuard — Liquidity-Aware Squads v4 Treasury Policy Agent

> Autonomous Solana Squads v4 treasury policy agent powered by live CoinGecko Analyst API market & DEX pool data.

## Endpoints
- Streamable HTTP MCP: POST /mcp (and GET /mcp, DELETE /mcp with mcp-session-id header)
- Rate Limit: 30 requests/minute per IP on /mcp
- Optional Auth: Bearer token via MCP_DEMO_TOKEN (if configured in environment)
- Health Check: GET /health
- Stdio Transport: npm run stdio --workspace=apps/mcp-server

## Registered MCP Tools (6)
1. evaluate_treasury_policy [readOnlyHint: true]
   - Input: { mode: "devnet" | "mainnet", multisigPda?: string, monthlyBurnUsd?: number }
   - Behavior: Reads live Squads v4 Vault 0 SOL + SPL balances, fetches live CoinGecko prices & deepest Solana DEX pools, evaluates EXIT_RISK & PRICE_DIVERGENCE guardrails, and returns Paper vs. Realizable Runway, Tranche Plan, and SHA-256 DataReceipts.

2. simulate_liquidity_tranches [readOnlyHint: true]
   - Input: { tokenMint: string, sellUsd: number, maxImpactPct?: number, maxDailyVolSharePct?: number }
   - Behavior: Fetches live CoinGecko Solana token price, deepest DEX pool depth, and 7-day OHLCV median volume (effectiveDailyVolume = min(vol24h, median7d)), then computes naive AMM impact vs. slippage-capped execution tranches.

3. draft_squads_rebalance_proposal [readOnlyHint: false, Devnet-only]
   - Input: { assetSymbol: string, dryRun?: boolean }
   - Behavior: Evaluates the Devnet Squads v4 treasury and submits a Tranche 1 VaultTransaction + Proposal using the Initiate-only agent keypair (with cooldown deduplication, guardrail checks, and embedded VG|T1/N|RECEIPT:<sha256_16> SPL Memo).

4. verify_agent_guardrail [readOnlyHint: false, Devnet-only]
   - Input: { transactionIndex: number }
   - Behavior: Deliberately attempts proposalApprove as the Initiate-only agent on Solana Devnet and verifies Squads v4 rejects it onchain with Unauthorized (6004).

5. list_squads_proposals [readOnlyHint: true]
   - Input: { mode: "devnet" | "mainnet", multisigPda?: string, limit?: number }
   - Behavior: Lists live Squads v4 proposals, approval counts, statuses, embedded receipt memos, and Explorer + https://backup.app.squads.so links.

6. get_agent_activity [readOnlyHint: true]
   - Input: { limit?: number }
   - Behavior: Read-only "what's new" activity summary returning recent autonomous daemon JSONL runs, latest Squads v4 proposals, and latest treasury evaluation summary with cited CoinGecko DataReceipt IDs.

## Registered MCP Resource Templates
- receipt://{id}
  - Returns exact canonical JSON and SHA-256 verification evidence for any cited CoinGecko DataReceipt ID.

## Provenance & Guardrail Guarantees
- Every market figure is wrapped in a DataReceipt { id, endpoint, params, fetchedAtUtc, summaryValue, sha256 }.
- All financial math is deterministic TypeScript (zero LLM arithmetic, zero fabricated fallback prices).
- AI agent holds Permission.Initiate ONLY on Squads v4 (SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf); humans hold 2-of-2 Vote & Execute authority.
- Market & onchain data powered by CoinGecko API (https://www.coingecko.com/en/api).
`;

interface SessionEntry {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

function constantTimeEquals(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB) && a.length === b.length;
}

function parseTrustProxyHops(override?: boolean | number): number {
  if (typeof override === 'boolean') {
    return override ? 1 : 0;
  }
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return Math.floor(override);
  }
  const raw = process.env['TRUST_PROXY']?.trim().toLowerCase();
  if (!raw || raw === 'false' || raw === '0' || raw === 'no') {
    return 0;
  }
  if (raw === 'true') {
    return 1;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

export function extractMcpClientIp(req: Request, trustProxyHops: number): string {
  if (trustProxyHops > 0) {
    const xff = req.headers['x-forwarded-for'];
    const rawList = Array.isArray(xff) ? xff.join(',') : (xff ?? '');
    const ips = rawList
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (ips.length > 0) {
      return ips[Math.max(0, ips.length - trustProxyHops)]!;
    }
    const xRealIp = req.headers['x-real-ip'];
    if (typeof xRealIp === 'string' && xRealIp.trim().length > 0) {
      return xRealIp.trim();
    }
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

export interface CreateMcpHttpAppOptions {
  rateLimitMaxPerMin?: number;
  demoToken?: string;
  trustProxy?: boolean | number;
  dataDir?: string;
  webBaseUrl?: string;
  fetchFn?: typeof globalThis.fetch;
}

export function createMcpHttpApp(options?: CreateMcpHttpAppOptions): {
  app: Express;
  closeAllSessions: () => Promise<void>;
} {
  const app = express();
  const trustProxyHops = parseTrustProxyHops(options?.trustProxy);
  app.set('trust proxy', trustProxyHops > 0 ? trustProxyHops : false);
  app.use(express.json({ limit: '1mb' }));

  const runStore = createRunStore(options?.dataDir ? { dataDir: options.dataDir } : undefined);
  const sessions = new Map<string, SessionEntry>();
  const rateBuckets = new Map<string, RateBucket>();
  const rateWindowMs = 60_000;
  const maxRequestsPerWindow =
    options?.rateLimitMaxPerMin ?? (Number(process.env['MCP_RATE_LIMIT_MAX'] ?? '30') || 30);

  const mcpRateLimitMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    const ip = extractMcpClientIp(req, trustProxyHops);
    const now = Date.now();
    const existing = rateBuckets.get(ip);

    if (!existing || existing.resetAtMs <= now) {
      if (rateBuckets.size > 5000) {
        for (const [k, b] of rateBuckets.entries()) {
          if (b.resetAtMs <= now) {
            rateBuckets.delete(k);
          }
        }
      }
      rateBuckets.set(ip, { count: 1, resetAtMs: now + rateWindowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequestsPerWindow) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: `Rate limit exceeded (${maxRequestsPerWindow} req/min). Retry in ${retryAfterSec}s.`,
        },
        id: null,
      });
      return;
    }

    next();
  };

  const mcpAuthMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    const configuredToken = (options?.demoToken ?? process.env['MCP_DEMO_TOKEN'] ?? '').trim();
    const authHeader = req.headers['authorization'];
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';

    const hasValidToken = Boolean(
      configuredToken && token && constantTimeEquals(token, configuredToken),
    );
    res.locals['hasValidBearerToken'] = hasValidToken;

    if (!configuredToken) {
      next();
      return;
    }

    if (!hasValidToken) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: {
          code: -32002,
          message: 'Unauthorized: valid Bearer MCP_DEMO_TOKEN required.',
        },
        id: null,
      });
      return;
    }

    next();
  };

  const sendHealthJson = async (req: Request, res: Response): Promise<void> => {
    try {
      const lite = req.query['lite'] === '1' || req.query['lite'] === 'true';
      if (lite) {
        res.status(200).json(getProcessHealthLite());
        return;
      }

      const fresh = req.query['fresh'] === '1' || req.query['fresh'] === 'true';
      const strict = req.query['strict'] === 'true';
      const report = await checkSystemHealth({
        service: 'vaultguard-mcp-server',
        dataDir: options?.dataDir,
        fresh,
      });
      const httpStatus =
        !report.storeWritable || (strict && report.status !== 'ok') ? 503 : 200;
      res.status(httpStatus).json({
        ...report,
        activeSessions: sessions.size,
        authEnabled: Boolean((options?.demoToken ?? process.env['MCP_DEMO_TOKEN'] ?? '').trim()),
        rateLimitPerMin: maxRequestsPerWindow,
      });
    } catch (err) {
      res.status(503).json({
        status: 'unhealthy',
        service: 'vaultguard-mcp-server',
        version: '0.1.0',
        uptimeSeconds: Math.floor(process.uptime()),
        storeWritable: false,
        coinGeckoReachable: false,
        rpcReachable: false,
        timestampUtc: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  app.get('/api/health', (req: Request, res: Response) => {
    void sendHealthJson(req, res);
  });

  app.get('/health', (req: Request, res: Response) => {
    void sendHealthJson(req, res);
  });

  app.get('/llms.txt', (_req: Request, res: Response) => {
    res.type('text/plain; charset=utf-8').send(LLMS_TXT_MANIFEST);
  });

  app.use('/mcp', mcpRateLimitMiddleware, mcpAuthMiddleware);

  app.post('/mcp', async (req: Request, res: Response) => {
    try {
      const sessionIdHeader = req.headers['mcp-session-id'];
      const sessionId = typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;

      if (sessionId && sessions.has(sessionId)) {
        const entry = sessions.get(sessionId)!;
        await entry.transport.handleRequest(req, res, req.body);
        return;
      }

      if (!sessionId && isInitializeRequest(req.body)) {
        const hasValidBearerToken = Boolean(res.locals['hasValidBearerToken']);
        const server = createVaultGuardMcpServer({
          isRemoteTransport: true,
          hasValidBearerToken,
          webBaseUrl: options?.webBaseUrl,
          fetchFn: options?.fetchFn,
        });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (newSessionId) => {
            sessions.set(newSessionId, { server, transport });
            const nowUtc = new Date().toISOString();
            runStore.upsertSession({
              sessionId: newSessionId,
              kind: 'mcp',
              createdAtUtc: nowUtc,
              lastSeenAtUtc: nowUtc,
              meta: { authenticated: hasValidBearerToken },
            });
          },
          onsessionclosed: async (closedId) => {
            const existing = sessions.get(closedId);
            sessions.delete(closedId);
            runStore.deleteSession(closedId);
            if (existing) {
              await existing.server.close().catch(() => undefined);
            }
          },
        });

        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid) {
            sessions.delete(sid);
            runStore.deleteSession(sid);
          }
        };

        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      res.status(400).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Bad Request: Missing valid mcp-session-id or initialize payload.',
        },
        id: null,
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal server error',
          },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', async (req: Request, res: Response) => {
    const sessionIdHeader = req.headers['mcp-session-id'];
    const sessionId = typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;
    if (!sessionId || !sessions.has(sessionId)) {
      res.status(400).send('Invalid or missing mcp-session-id header.');
      return;
    }
    const entry = sessions.get(sessionId)!;
    await entry.transport.handleRequest(req, res);
  });

  app.delete('/mcp', async (req: Request, res: Response) => {
    const sessionIdHeader = req.headers['mcp-session-id'];
    const sessionId = typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;
    if (!sessionId || !sessions.has(sessionId)) {
      res.status(400).send('Invalid or missing mcp-session-id header.');
      return;
    }
    const entry = sessions.get(sessionId)!;
    await entry.transport.handleRequest(req, res);
  });

  async function closeAllSessions(): Promise<void> {
    const entries = Array.from(sessions.values());
    sessions.clear();
    await Promise.all(
      entries.map(async (entry) => {
        await entry.transport.close().catch(() => undefined);
        await entry.server.close().catch(() => undefined);
      }),
    );
  }

  return { app, closeAllSessions };
}

export function resolveMcpPort(explicitPort?: number): number {
  if (explicitPort !== undefined && Number.isFinite(explicitPort) && explicitPort >= 0) {
    return explicitPort;
  }
  const raw = process.env['PORT']?.trim() || process.env['MCP_PORT']?.trim() || '4001';
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 4001;
}

export async function startMcpHttpServer(
  port?: number,
  options?: CreateMcpHttpAppOptions,
  host = process.env['HOST']?.trim() || '0.0.0.0',
): Promise<{
  server: Server;
  port: number;
  close: () => Promise<void>;
}> {
  const targetPort = resolveMcpPort(port);
  const { app, closeAllSessions } = createMcpHttpApp(options);

  return new Promise((resolve, reject) => {
    const httpServer = app.listen(targetPort, host, () => {
      const address = httpServer.address();
      const boundPort =
        typeof address === 'object' && address !== null ? address.port : targetPort;
      resolve({
        server: httpServer,
        port: boundPort,
        close: async () => {
          await closeAllSessions();
          await new Promise<void>((resClose, rejClose) => {
            httpServer.close((err) => (err ? rejClose(err) : resClose()));
          });
        },
      });
    });
    httpServer.on('error', reject);
  });
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  startMcpHttpServer()
    .then(({ port, close }) => {
      console.log(`[VaultGuard MCP] Streamable HTTP server listening on http://localhost:${port}/mcp`);
      console.log(`[VaultGuard MCP] Discovery manifest: http://localhost:${port}/llms.txt`);
      const shutdown = (): void => {
        void close().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[VaultGuard MCP] Failed to start HTTP server:', err);
      process.exit(1);
    });
}
