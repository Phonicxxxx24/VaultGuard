# VaultGuard Environment Variable Reference

VaultGuard keeps `.env.example` minimal (`COINGECKO_PRO_API_KEY` and `COINGECKO_ENV`). Every other setting either uses a safe code default or is populated automatically by `npm run setup:devnet`.

For hosted Railway deployments and optional Telegram bot setup, see [`docs/DEPLOY.md`](DEPLOY.md) and [`.env.production.example`](../.env.production.example).

---

## Core Required Variable

| Name | Default / Created By | Purpose | Secret |
| :--- | :--- | :--- | :--- |
| `COINGECKO_PRO_API_KEY` | *(required, empty in `.env.example`)* | CoinGecko Analyst/Pro API key (`packages/core/src/coingecko/client.ts`). Only key needed for Mainnet Read Mode & `npm run doctor`. | **Yes** |
| `COINGECKO_ENV` | `pro` | CoinGecko SDK environment (`pro` or `demo`). | No |
| `COINGECKO_DEMO_API_KEY` | *(unset)* | Optional CoinGecko Demo API key if setting `COINGECKO_ENV` to `demo`. | **Yes** |

---

## Server Ports, Solana RPC & Persistence

| Name | Default / Created By | Purpose | Secret |
| :--- | :--- | :--- | :--- |
| `PORT` | *(unset)* | Primary HTTP bind port read first by Web (`apps/web`), MCP (`apps/mcp-server`), and `CONSOLE_PUBLIC_URL` fallback. | No |
| `WEB_PORT` | `3000` (used if `PORT` unset) | Fallback port for Next.js Web UI (`apps/web/scripts/run-next.mjs`) and alert console links. | No |
| `MCP_PORT` | `4001` (used if `PORT` unset) | Fallback port for Streamable HTTP MCP server (`apps/mcp-server/src/index.ts`). | No |
| `NEXT_PUBLIC_MCP_PUBLIC_URL` | `http://localhost:4001/mcp` | Public MCP URL displayed inside UI connection snippets (safe browser variable). | No |
| `WEB_BASE_URL` | *(unset)* | Server-side base URL for standalone MCP (`apps/mcp-server`) to fetch `GET {WEB_BASE_URL}/api/runs` instead of reading `RunStore` from disk (leave unset locally or when sharing `DATA_DIR`). | No |
| `DATA_DIR` | `./data/runtime` | Directory for `RunStore` JSONL logs, `alert-state.json`, stale-restart caches, sessions, and polling lockfile (created automatically if missing). Mount a persistent volume at `/data` on Railway (`DATA_DIR=/data`); Railway volumes mount to one service only, so a separate MCP service should set `WEB_BASE_URL` instead. | No |
| `SOLANA_RPC_URL` | *(unset)* | Optional global Solana RPC override for both Devnet/Mainnet (keep out of client code; if using a keyed Helius/QuickNode URL, treat it as a secret). | **Yes** (if keyed URL) |
| `SOLANA_DEVNET_RPC_URL` | `https://api.devnet.solana.com` | Devnet RPC endpoint when `SOLANA_RPC_URL` is unset. | **Yes** (if keyed URL) |
| `SOLANA_MAINNET_RPC_URL` | `https://api.mainnet-beta.solana.com` | Mainnet RPC endpoint when `SOLANA_RPC_URL` is unset. | **Yes** (if keyed URL) |
| `SOLANA_ACTIVE_MODE` | *(unset)* | Optional safety lock; setting to `mainnet` blocks all Devnet writes server-side. | No |
| `DAEMON_INTERVAL_MS` | `600000` (10 min) | Polling cycle interval in milliseconds for `apps/daemon`. | No |
| `RUN_ONCE` | `false` | When `true`, `apps/daemon` runs a single cycle and exits without starting polling loops. | No |

---

## Hosted Proxy & Operator Security (`B2` / `B3` / `B4`)

> **Important `TRUST_PROXY` Guidance:**  
> Hosted deployments behind a reverse proxy or load balancer (Caddy, Nginx, Fly, Render, Railway) **MUST set `TRUST_PROXY=true`** (or hop count `1`, `2`, ...) so per-IP rate limiters (`apps/web` and `apps/mcp-server`) parse the rightmost proxy-appended client IP from `X-Forwarded-For` and production HTTPS termination headers work cleanly. Local unproxied development defaults to **`TRUST_PROXY=false`** (which ignores `X-Forwarded-For` headers so callers cannot spoof IPs).

| Name | Default / Created By | Purpose | Secret |
| :--- | :--- | :--- | :--- |
| `TRUST_PROXY` | `false` (set `true` on hosted proxies) | Enables trusted `X-Forwarded-For` (rightmost N hops) and `X-Forwarded-Proto` handling. | No |
| `PUBLIC_ACTIONS` | `readonly` when `NODE_ENV=production`; else `full` | Controls Devnet write/proof routes on web console (`readonly` requires `x-demo-token`, `limited` caps 1 action/60s & max 3 Active proposals, `full` is unrestricted). | No |
| `DEMO_TOKEN` | *(unset)* | Primary operator token sent via `x-demo-token` (or `Operator Unlock` popover) to unlock mutating Devnet actions & `POST /api/admin/reset` when `PUBLIC_ACTIONS=readonly`. | **Yes** |
| `DEMO_ACTION_TOKEN` | *(unset)* | Compatibility alias for `DEMO_TOKEN` (either env var is accepted). | **Yes** |
| `OPERATOR_TOKEN` | *(unset)* | Legacy alias checked if neither `DEMO_TOKEN` nor `DEMO_ACTION_TOKEN` is set. | **Yes** |
| `MCP_DEMO_TOKEN` | *(unset)* | Bearer token for `apps/mcp-server` (`401` if unset/mismatch when set). Also enables non-`dryRun` remote MCP tool calls and acts as last fallback for `DEMO_TOKEN`. | **Yes** |
| `MCP_RATE_LIMIT_MAX` | `30` | Requests/min per IP limit on MCP `POST /mcp`. | No |
| `WEB_RATE_LIMIT_READ_MAX` | `60` | Requests/min per IP limit on web read endpoints (`/api/evaluate`, `/api/proposals`, `/api/runs`, `/api/operator`). | No |
| `WEB_RATE_LIMIT_WRITE_MAX` | `15` | Requests/min per IP limit on web write endpoints (`/api/propose`, `/api/test-guardrail`, `/api/signers/execute`, `/api/notify/test`, `/api/admin/reset`). | No |
| `WEB_RATE_LIMIT_MAX` | *(override)* | Global fallback override for both web read/write rate limits. | No |

---

## Devnet Sandbox Variables *(Auto-Generated by `npm run setup:devnet`)*

You do **not** need to fill these manually. Without them, Mainnet Read Mode still works with just `COINGECKO_PRO_API_KEY`, while Devnet write features prompt you to run `npm run setup:devnet`.

| Name | Default / Created By | Purpose | Secret |
| :--- | :--- | :--- | :--- |
| `SQUADS_DEVNET_MULTISIG_PDA` | Created by `setup:devnet` | Active Devnet Squads v4 2-of-3 Multisig PDA address. | No |
| `SQUADS_DEVNET_VAULT_PDA` | Created by `setup:devnet` | Squads Vault 0 PDA address holding Devnet SPL test tokens. | No |
| `DEVNET_USDC_MINT` | Created by `setup:devnet` | Devnet test stablecoin SPL mint mapped to Mainnet USDC feed. | No |
| `DEVNET_VOLATILE_MINT` | Created by `setup:devnet` | Devnet test volatile SPL mint mapped to Mainnet JUP feed. | No |
| `DEVNET_SETTLEMENT_PUBKEY` | Created by `setup:devnet` | Devnet destination ATA owner for Tranche 1 settlement transfers. | No |
| `AGENT_PROPOSER_SECRET_KEY` | Created by `setup:devnet` | Base58 Devnet test keypair for the `Initiate`-only (`mask=1`) agent member. | **Yes** |
| `DEMO_SIGNER_1_SECRET_KEY` | Created by `setup:devnet` | Base58 Devnet test keypair for human signer 1 (`mask=7`). | **Yes** |
| `DEMO_SIGNER_2_SECRET_KEY` | Created by `setup:devnet` | Base58 Devnet test keypair for human signer 2 (`mask=7`). | **Yes** |

---

## Telegram alerts

*(Optional — not part of the main setup path.)*

Telegram notifications and two-way slash commands (`/status`, `/news`, `/tranches`, `/proposals`, `/help`) are completely optional. Leave all five variables unset unless you want push alerts or chat queries.

### Setup Steps
1. **Create a bot with `@BotFather`:** Open [@BotFather](https://t.me/BotFather) in Telegram, send `/newbot`, choose a name/username, and copy the bot token (`<digits>:<35-char-secret>`). Never paste this token into client code or git.
2. **Find your numeric chat ID:** Send a message to your bot (or add it to a private group), then call `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates` once or message `@userinfobot` to get the integer `chat.id` (negative integer for groups/channels).
3. **Configure the 5 variables below** in `.env` (or production host secrets):

| Name | Default / Created By | Purpose | Secret |
| :--- | :--- | :--- | :--- |
| `TELEGRAM_BOT_TOKEN` | *(unset)* | Telegram Bot API token from `@BotFather` (server-side only). | **Yes** |
| `TELEGRAM_CHAT_ID` | *(unset)* | Destination numeric chat ID for outbound state-transition push alerts (`BREACH_STARTED`, `PROPOSAL_DRAFTED`, `PROPOSAL_EXECUTED`, `BREACH_CLEARED`). | No |
| `TELEGRAM_ALLOWED_CHAT_IDS` | *(unset — denies all commands)* | Comma-separated allowlist of numeric Telegram chat IDs permitted to execute `/status`, `/news`, `/tranches`, `/proposals`, `/help`. | No |
| `TELEGRAM_POLLING_ENABLED` | `true` locally when unset; `false` when `NODE_ENV=production` | Enables/disables two-way `getUpdates` long-polling in `apps/daemon` (explicitly set `false` when you only want outbound alerts). | No |
| `CONSOLE_PUBLIC_URL` | `http://localhost:<PORT\|WEB_PORT\|3000>/console` | Full console URL included in compact Telegram alert action links (`NEXT_PUBLIC_APP_URL` also supported). | No |

### Critical Polling Guardrails
- **One polling process per bot token:** Telegram only permits a single active `getUpdates` consumer per token. `apps/daemon` enforces an exclusive PID+timestamp lockfile (`telegram-poller.lock` in `DATA_DIR`) and **fails fast** on HTTP `409 Conflict` if another poller uses the same token.
- **Separate dev and prod bots:** Always create **two distinct bots with `@BotFather`** — one token for local dev testing and a separate token for production — so local runs never steal updates from or collide (`409`) with production.
