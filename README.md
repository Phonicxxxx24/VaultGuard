# VaultGuard — Liquidity-Aware Squads v4 Treasury Policy Agent

> **Track:** Superteam Earn × CoinGecko — **Long Tail: AI Agents with CoinGecko Data**
> **Stack:** TypeScript (strict), Next.js 15 (App Router), Tailwind CSS, `@coingecko/coingecko-typescript`, `@sqds/multisig` (Squads v4), `@solana/web3.js`, `@solana/spl-token`, `@modelcontextprotocol/sdk`, Zod, Vitest.

## What It Is

VaultGuard is an autonomous **Solana Squads v4 treasury policy agent** that prevents DAOs from mistaking paper token balances (`q × p`) for real operating runway. It audits live Vault 0 token holdings against **CoinGecko Analyst API** DEX pool reserves, 7-day OHLCV median volume, and token security metadata in deterministic TypeScript to compute liquidity haircuts (`R = L/2`) and SHA-256 verifiable `DataReceipt` records. When a treasury breaches policy guardrails, the agent uses an **`Initiate`-only (Mask 1)** Squads v4 keypair to propose slippage-capped exit tranches onchain while human signers retain full 2-of-2 approval and execution custody.

---

## Live URL & Demo Video

- **Live URL:** Pending final Railway deployment from this branch (see [Deploy on Railway](#deploy-on-railway); `README` will be updated with the generated `*.up.railway.app` URL upon deploy).
- **3-Minute Demo Video:** Pending final recording after deployment (`[Add Demo Video URL Here]`).

---

## Architecture Overview

VaultGuard follows a strict **Monitor → Deterministic Reason → Initiate-Only Act** architecture across four workspace packages:

```text
┌───────────────────────────────────────────────────────────────────────────┐
│  Solana Vault 0 (Devnet / Mainnet)    CoinGecko Analyst API (Pro SDK)     │
│  SOL + SPL + Token-2022 Balances      Prices, Pools, Security, 7d OHLCV   │
└───────────────────┬──────────────────────────────────┬────────────────────┘
                    │                                  │ SHA-256 DataReceipts
                    ▼                                  ▼
┌───────────────────────────────────────────────────────────────────────────┐
│  packages/core — Deterministic Domain Engine                              │
│  • AMM Liquidity Haircut (R = L/2), Effective Vol = min(24h, 7d Median)   │
│  • Policy Rules: Stable Runway, Concentration, EXIT_RISK, PRICE_DIVERGENCE│
│  • Slippage-Capped Tranche Sizer + Receipt-Cited Explainer                │
│  • Squads v4 Client (Initiate-Only Propose + Guardrail Proof) & Notifier  │
└───────────┬──────────────────────────┬────────────────────────┬───────────┘
            │                          │                        │
            ▼                          ▼                        ▼
┌───────────────────────┐  ┌───────────────────────┐  ┌─────────────────────┐
│ apps/daemon           │  │ apps/mcp-server       │  │ apps/web            │
│ • Interval Monitor    │  │ • POST /mcp (HTTP)    │  │ • / Overview Page   │
│ • Cooldown Dedupe     │  │ • Stdio Transport     │  │ • /console Dashboard│
│ • JSONL Run Trace     │  │ • GET /llms.txt       │  │ • Devnet Sandbox +  │
│ • Two-Way Telegram Bot│  │ • 6 Tools + receipt://│  │   Mainnet Read Mode │
└───────────────────────┘  └───────────────────────┘  └─────────────────────┘
```

### Core Guarantees
- **Zero LLM Math:** All valuation, AMM price impact, runway, concentration excess, and tranche sizing live in pure deterministic TypeScript under `packages/core/src/math/`.
- **Zero Fabricated Market Data:** Every price, reserve, security score, and OHLCV candle comes from `@coingecko/coingecko-typescript`, wrapped in a canonical JSON SHA-256 `DataReceipt`. If an upstream call fails, VaultGuard surfaces an explicit `UNAVAILABLE` state.
- **Cryptographic Custody Guardrail:** The AI agent keypair holds **`Permission.Initiate` (`mask = 1`) ONLY** on Squads v4. Solana rejects any attempt by the agent to vote, approve, or execute transfers (`Unauthorized / 6004`), while human signers retain 2-of-2 approval and execution control.

---

## Three Ways to Run

Choose the path that matches how you want to inspect or run VaultGuard:

### 1. Live URL *(Zero Setup)*
- **Live Operations Console:** Pending Railway deploy URL (see [Live URL & Demo Video](#live-url--demo-video) and [Deploy on Railway](#deploy-on-railway)).
- Inspect any real Solana Mainnet Squads v4 Multisig PDA in **Mainnet Read Mode**, review Devnet read-only views, inspect plain-English summaries, and audit SHA-256 `DataReceipt` provenance bundles directly in the browser (`PUBLIC_ACTIONS=readonly`, `TRUST_PROXY=true`).

### 2. Read-Only Local with One CoinGecko Key *(Mainnet Read Mode in 60s)*
Requires **only `COINGECKO_PRO_API_KEY`** — no Solana private keys or Devnet setup needed:

```bash
cp .env.example .env
# Edit .env and set COINGECKO_PRO_API_KEY (see .env.example)
npm install
npm run doctor   # Verifies 1-key Mainnet Read Mode readiness (exits 0)
npm run dev:web  # Launches http://localhost:3000/console
```

Switch to **Mainnet Read Mode** on `/console` and paste any Mainnet Squads v4 Multisig PDA. Devnet-only mutation buttons display clear `run setup:devnet` guidance instead of errors.

### 3. Full Autonomous Devnet via `setup:devnet`
Bootstraps a live 2-of-3 Devnet Squads v4 multisig (`Initiate`-only Mask 1 agent + two Mask 7 human signers), mints test Vault 0 liquidity, creates `policy.config.json`, and writes all Devnet vars to `.env`:

```bash
cp .env.example .env
# Edit .env and set COINGECKO_PRO_API_KEY
npm install
npm run setup:devnet
npm run doctor
npm run dev:web      # Overview (/) & Console (/console)
```

Optional Devnet services (separate terminals):

```bash
npm run dev:daemon   # Autonomous monitor + JSONL RunStore trace
npm run dev:mcp      # Streamable HTTP MCP server (reads PORT -> MCP_PORT -> 4001)
npm run demo:reset   # Re-settle Active Devnet proposals & top up Vault 0 balances
```

---

## Environment Variables

[`.env.example`](.env.example) stays minimal with just `COINGECKO_PRO_API_KEY` and `COINGECKO_ENV`. Every optional variable has safe defaults or is generated by `setup:devnet` (full table in [`docs/ENV.md`](docs/ENV.md)):

| Group | Key Variables | Purpose / Default |
| :--- | :--- | :--- |
| **Core Market Data** | `COINGECKO_PRO_API_KEY` *(secret)*, `COINGECKO_ENV` (`pro`) | Required for `@coingecko/coingecko-typescript` SDK calls. |
| **Ports & Storage** | `PORT`, `WEB_PORT` (`3000`), `MCP_PORT` (`4001`), `DATA_DIR` (`./data/runtime`) | Bind port precedence (`PORT` first) and `RunStore` atomic JSONL directory (`/data` volume on Railway). |
| **Solana RPC** | `SOLANA_RPC_URL` *(secret if keyed)*, `SOLANA_ACTIVE_MODE` | Optional RPC override (`devnet`/`mainnet` defaults) & optional mainnet read lock. |
| **Hosted Security** | `PUBLIC_ACTIONS` (`readonly` in prod), `TRUST_PROXY` (`false` locally / `true` hosted), `DEMO_TOKEN` *(secret)*, `MCP_DEMO_TOKEN` *(secret)*, `WEB_BASE_URL` | Operator Unlock (`x-demo-token`), MCP Bearer auth, standalone MCP `/api/runs` URL, and proxy IP limits. |
| **Devnet Sandbox** | `SQUADS_DEVNET_MULTISIG_PDA`, `SQUADS_DEVNET_VAULT_PDA`, `DEVNET_*_MINT`, `DEVNET_SETTLEMENT_PUBKEY`, `AGENT_PROPOSER_SECRET_KEY`, `DEMO_SIGNER_*_SECRET_KEY` | Generated automatically by `npm run setup:devnet` (stored server-side only). |
| **Telegram *(Optional)*** | `TELEGRAM_BOT_TOKEN` *(secret)*, `TELEGRAM_CHAT_ID`, `TELEGRAM_ALLOWED_CHAT_IDS`, `TELEGRAM_POLLING_ENABLED`, `CONSOLE_PUBLIC_URL` | Transition-only push alerts + allowlisted slash commands; run only one poller per token. |

---

## How CoinGecko API is Used

All market intelligence uses the official **`@coingecko/coingecko-typescript`** SDK (`packages/core/src/coingecko/`), verified against `coingecko-docs` with zero raw `fetch`/`axios` calls and explicit typed exception handling (`RateLimitError`, `AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `APIError`).

| Capability | Verified SDK Method | Policy / Math Usage |
| :--- | :--- | :--- |
| **Multi-Token Spot Prices** | `client.onchain.simple.networks.tokenPrice.getAddresses` | Paper valuation ($q_i \cdot p_i$) & `PRICE_DIVERGENCE` baseline |
| **Top Solana DEX Pools** | `client.onchain.networks.tokens.pools.get` | Deepest valid pool `reserve_in_usd` ($R_i = L_i/2$), 24h volume, pool spot price |
| **Token Security & Metadata** | `client.onchain.networks.tokens.info.get` & `tokens.getAddress` | `EXIT_RISK` guardrail (`gt_score`, active mint authority, top-10 holder %) |
| **Pool OHLCV & Volatility** | `client.onchain.networks.pools.ohlcv.getTimeframe` | 7-day realized volatility & `medianDailyVolume7d` (`min(24h, 7d Median)` cap) |

### Analyst Features, Caching & Provenance
- **TTL Caching (`packages/core/src/coingecko/client.ts`):** 60s TTL for prices and pools; 300s TTL for token security info and OHLCV candles to stay well within Analyst plan rate limits.
- **Effective Daily Volume Cap:** Prevents 1-day wash-trading or volume spikes from distorting tranche safety by computing `effectiveDailyVolumeUsd = min(poolVolume24hUsd, medianDailyVolume7dUsd)`.
- **Spot vs. Pool Divergence (`PRICE_DIVERGENCE`):** Blocks auto-drafting if spot price and deepest DEX pool price diverge beyond `maxSpotPoolDivergencePct` (default `5%`).
- **SHA-256 `DataReceipt` Provenance (`packages/core/src/receipts.ts`):** Every API response is hashed via canonical sorted JSON into a `DataReceipt` (`id`, `endpoint`, `params`, `fetchedAtUtc`, `summaryValue`, `sha256`). Receipts are inspectable in the UI drawer and via the MCP `receipt://{id}` resource.
- **Attribution:** **"Powered by CoinGecko API"** attribution linking to [CoinGecko API](https://www.coingecko.com/en/api) is visibly displayed on both `/` (overview header, footer) and `/console` (header badge, footer, receipt drawer), as well as in MCP responses and Telegram alerts.

---

## How Solana is Used

VaultGuard integrates natively with **Squads v4 (`SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`)** via `@sqds/multisig`, `@solana/web3.js`, and `@solana/spl-token` (`packages/core/src/solana/`):

1. **`Permission.Initiate` (`mask = 1`) Cryptographic Guardrail:**
   - `scripts/setup-devnet.ts` creates a 2-of-3 Squads v4 multisig where two human signers receive `Permissions.all()` (`mask = 7`) and the AI agent keypair receives `Permissions.fromPermissions([Permission.Initiate])` (`mask = 1`).
   - `apps/web` (`POST /api/evaluate`) reads the live `Multisig` account onchain to verify `permissions.mask === 1` directly from Solana state.
   - `proveInitiateOnlyGuardrail()` (`packages/core/src/solana/guardrailProof.ts`) deliberately calls `multisig.rpc.proposalApprove` with the agent keypair and verifies Solana rejects it in simulation with `Unauthorized` (`6004`) — zero fees burned.

2. **Two-Step Onchain Proposal Lifecycle + SPL Memo Proof:**
   - On policy breach (when not blocked by `ILLIQUID_EXIT_BLOCKED`, `EXIT_RISK`, `PRICE_DIVERGENCE`, or Active-proposal cooldown), the agent submits two sequential transactions (`squadsClient.ts`):
     1. `multisig.rpc.vaultTransactionCreate` (Tranche 1 transfer from Vault 0 PDA + SPL Memo `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` embedding `VG|T1/N|RECEIPT:<sha256_16>`)
     2. `multisig.rpc.proposalCreate` (`isDraft: false`)
   - Human signers execute 2/2 `proposalApprove` + `vaultTransactionExecute` (either via the console **`Demo 2/2 Human Approve & Execute`** button or directly in the Squads UI).

3. **Devnet Live Sandbox & Mainnet Read Mode:**
   - **Devnet Sandbox (Default):** Reads real Devnet Vault 0 SPL + SOL balances and maps test mints transparently to live Mainnet CoinGecko liquidity feeds via `policy.config.json`.
   - **Mainnet Read Mode:** Accepts any real Mainnet Squads v4 Multisig PDA or Vault PDA, evaluates live Mainnet balances and CoinGecko DEX pools, and constructs an inspectable unsigned `TransactionMessage` preview without requiring private keys.

4. **RPC Rate-Limit Protection & TTL Caching:**
   - `createSolanaConnection()` passes `disableRetryOnRateLimit: true` and a custom fetch queue limiting in-flight RPC calls to max 2 concurrent requests with 200ms spacing and up to 4 `429` exponential backoff + jitter retries (`Retry-After` aware).
   - `POST /api/evaluate` and `GET /api/proposals` share a 10-second TTL cache with manual `forceRefresh` bypass.

5. **Inspecting Devnet Multisigs in Squads UI:**
   - Open **[https://backup.app.squads.so](https://backup.app.squads.so)**, select Custom RPC **`https://api.devnet.solana.com`**, and paste `SQUADS_DEVNET_MULTISIG_PDA`.
   - *Note:* Do **not** use `devnet.squads.so` (legacy Squads v3 only).

---

## MCP Client Setup (Agentic Integration)

`apps/mcp-server` exposes a Streamable HTTP endpoint (`POST/GET/DELETE /mcp`), a plain-text discovery manifest (`GET /llms.txt`), a health check (`GET /api/health`, alias `/health`), and a local `stdio` transport (`npm run stdio --workspace=apps/mcp-server`).

### Registered MCP Tools (6) & Resource Template
1. `evaluate_treasury_policy` *(read-only)* — Evaluate Devnet or Mainnet Squads v4 Vault 0 policy & liquidity runway.
2. `simulate_liquidity_tranches` *(read-only)* — Simulate naive vs. slippage-capped tranches for any Solana mint and USD size.
3. `draft_squads_rebalance_proposal` *(Devnet-only write)* — Draft a Tranche 1 Squads v4 proposal with cooldown & guardrail checks.
4. `verify_agent_guardrail` *(Devnet-only)* — Prove `Initiate`-only agent fails `proposalApprove` with Squads `Unauthorized (6004)`.
5. `list_squads_proposals` *(read-only)* — Inspect onchain Squads v4 proposals, votes, statuses, and SPL Memo hashes.
6. `get_agent_activity` *(read-only)* — Return recent daemon JSONL logs, latest Squads v4 proposals, and latest evaluation with cited `DataReceipt` IDs.
- Resource template: `receipt://{id}` — Canonical JSON and SHA-256 verification evidence for any cited `DataReceipt`.

### Claude Code / Cursor / Antigravity Config

**Streamable HTTP (`http://localhost:4001/mcp`):**
```json
{
  "mcpServers": {
    "vaultguard": {
      "type": "http",
      "url": "http://localhost:4001/mcp"
    }
  }
}
```

**Local Stdio Transport:**
```json
{
  "mcpServers": {
    "vaultguard": {
      "command": "npm",
      "args": ["run", "stdio", "--workspace=apps/mcp-server"]
    }
  }
}
```

You can also click **`Connect AI Chatbot (MCP)`** in the web console header to copy the endpoint, config JSON, and example prompts directly.

---

## Telegram alerts

*(Optional — not part of the main setup path.)*

Telegram push alerts and slash commands are **optional** and not required for Mainnet Read Mode or Devnet Squads evaluation:

1. **Create a bot with `@BotFather`:** Send `/newbot` to [@BotFather](https://t.me/BotFather) and save the bot token.
2. **Find your chat ID:** Send a message to your bot and check `getUpdates` (or `@userinfobot`) to find your numeric `chat.id`.
3. **Set the 5 variables** in `.env` (documented in detail in [`docs/ENV.md#telegram-alerts`](docs/ENV.md#telegram-alerts)):
   - `TELEGRAM_BOT_TOKEN` *(secret)*
   - `TELEGRAM_CHAT_ID` *(destination chat for state-transition alerts)*
   - `TELEGRAM_ALLOWED_CHAT_IDS` *(comma-separated allowlist required for commands)*
   - `TELEGRAM_POLLING_ENABLED` *(`true` only on the polling daemon, `false` to disable polling)*
   - `CONSOLE_PUBLIC_URL` *(console link included in compact alerts)*
4. **Operational safety:** Run **only one polling process per bot token** (guarded by a PID+timestamp lockfile and fail-fast HTTP `409 Conflict` check) and always create **separate bots/tokens for dev and prod** so local testing never collides with production.

- **Compact Transition Alerts:** Emitted via Node `fetch` (`parse_mode: 'HTML'`) only on genuine transitions (`BREACH_STARTED`, `PROPOSAL_DRAFTED`, `PROPOSAL_EXECUTED`, `BREACH_CLEARED`) with Paper vs. Realizable USD, Stable Runway, `"N receipts, bundle <short hash>"`, and Console/Explorer links.
- **Commands (`TELEGRAM_ALLOWED_CHAT_IDS`):** `/status`, `/news`, `/tranches`, `/proposals`, `/help`.

---

## Deploy on Railway

VaultGuard runs on **Node `>=20`** (engines `>=20` in `package.json`, pinned to `24.14.1` via `.nvmrc`) without Dockerfiles using two Railway services deployed from this single repository. Start from [`.env.production.example`](.env.production.example) (strictly blank placeholders; populate real values inside Railway **Service -> Variables**).

### Service Architecture (Two Services from One Repo)

1. **Service 1 — App + Daemon (`vaultguard-web`)** *(with Persistent Volume)*
   - **Build Command:** `npm ci && npm run build --workspace=apps/web`
   - **Start Command:** `npm run start:all`
     - Launches `next start -H 0.0.0.0 -p $PORT` and `apps/daemon` in one supervised process group, forwards `SIGINT`/`SIGTERM`, and exits cleanly if either process terminates.
   - **Healthcheck Path:** **`/api/health?lite=1`** (returns lightweight process `{ status, version, uptimeSeconds }` HTTP `200`; full `/api/health` runs 45s in-memory cached dependency checks for `storeWritable`, `coinGeckoReachable`, and `rpcReachable` with zero secrets).
   - **Persistent Volume:** Mount a Railway Volume at **`/data`** and set **`DATA_DIR=/data`** (locally `DATA_DIR` defaults to `./data/runtime`; `RunStore` creates the directory automatically if missing).

2. **Service 2 — Standalone MCP Server (`vaultguard-mcp`, optional)**
   - **Build Command:** `npm ci`
   - **Start Command:** `npm run start:mcp` (listens on `0.0.0.0` and Railway's `$PORT`).
   - **Healthcheck Path:** **`/api/health?lite=1`**.
   - **Cross-Service Daemon History (`WEB_BASE_URL`):** Because a Railway persistent volume mounts to **only one service**, set **`WEB_BASE_URL=https://<your-web-domain>`** on Service 2 so `get_agent_activity` fetches `GET {WEB_BASE_URL}/api/runs` over HTTPS with a 5s timeout (returning typed `UNAVAILABLE` on failure, never touching disk `RunStore`). Leave `WEB_BASE_URL` unset locally or when MCP shares `/data`.

### Exact Railway Environment Variables

Configure these in **Railway -> Service -> Variables** (never commit secrets; `.env.production.example` lists every key with empty values):

- **Core App + Proxy Security (Service 1 & Service 2):**
  - `COINGECKO_PRO_API_KEY` *(secret)* — CoinGecko Pro (or Demo) API key.
  - `COINGECKO_ENV` — Set to `pro` (or `demo`).
  - `PUBLIC_ACTIONS` — Set to **`readonly`** (also the automatic default when `NODE_ENV=production`) so public visitors cannot submit Devnet transactions without unlocking.
  - `TRUST_PROXY` — Set to **`true`** behind Railway's reverse proxy so per-IP rate limits and HTTPS detection (`X-Forwarded-For` / `X-Forwarded-Proto`) work accurately.
  - `DEMO_TOKEN` *(secret)* — High-entropy operator token used by `Operator Unlock` (`x-demo-token` header) to authorize Devnet actions & `POST /api/admin/reset` (`DEMO_ACTION_TOKEN` alias also accepted).
  - `MCP_DEMO_TOKEN` *(secret)* — Bearer token required on `POST/GET/DELETE /mcp` (and unlocks live non-`dryRun` execution for remote MCP clients).
  - `DATA_DIR` — Set to **`/data`** matching the mounted Railway Volume on Service 1.
  - `WEB_BASE_URL` *(Service 2 only)* — Public base URL of Service 1 (e.g., `https://<web-domain>`) so standalone MCP `get_agent_activity` reads daemon runs via `GET {WEB_BASE_URL}/api/runs`.
  - `SOLANA_RPC_URL` *(secret if keyed)* — Dedicated private/paid RPC endpoint URL recommended for hosted reliability (never rendered or logged).
  - `NEXT_PUBLIC_MCP_PUBLIC_URL` — Public HTTPS `/mcp` URL shown in UI copy snippets (e.g., `https://<mcp-domain>/mcp`).
- **Optional Devnet Sandbox Variables** *(only needed if enabling live Devnet actions behind `DEMO_TOKEN`)*:
  - `SQUADS_DEVNET_MULTISIG_PDA`, `SQUADS_DEVNET_VAULT_PDA`, `DEVNET_USDC_MINT`, `DEVNET_VOLATILE_MINT`, `DEVNET_SETTLEMENT_PUBKEY`, `AGENT_PROPOSER_SECRET_KEY` *(secret)*, `DEMO_SIGNER_1_SECRET_KEY` *(secret)*, `DEMO_SIGNER_2_SECRET_KEY` *(secret)*.
- **Optional Two-Way Telegram Variables (Service 1 only):**
  - `TELEGRAM_BOT_TOKEN` *(secret)* — Dedicated **production** bot token from `@BotFather` (never share tokens with local development).
  - `TELEGRAM_CHAT_ID` — Destination numeric chat ID for transition alerts.
  - `TELEGRAM_ALLOWED_CHAT_IDS` — Comma-separated numeric chat IDs allowed to invoke bot commands.
  - `TELEGRAM_POLLING_ENABLED` — Set to **`true` on ONLY ONE service** (Service 1 running `start:all`, **never** on `vaultguard-mcp` or multiple replicas). `apps/daemon` enforces a `telegram-poller.lock` file in `DATA_DIR` and fails fast if a second poller starts (`409 Conflict` / lock held).
  - `CONSOLE_PUBLIC_URL` — Public console URL (e.g., `https://<app-domain>/console`) embedded in alert action links.

### Generating a Public Domain on Railway

1. Open your Railway Service (`vaultguard-web`, and optionally `vaultguard-mcp`).
2. Go to **Settings -> Networking -> Public Networking -> Generate Domain**.
3. Railway provisions a `*.up.railway.app` TLS domain automatically.
4. Copy the generated domain into `CONSOLE_PUBLIC_URL` (`https://<web-domain>/console`) on Service 1, set `WEB_BASE_URL` (`https://<web-domain>`) on Service 2, and if exposing Service 2 publicly, set `NEXT_PUBLIC_MCP_PUBLIC_URL` (`https://<mcp-domain>/mcp`) on Service 1.

### Token Rotation

1. Generate new cryptographically random 32+ byte tokens for `DEMO_TOKEN` and `MCP_DEMO_TOKEN` (or rotate `COINGECKO_PRO_API_KEY`, `SOLANA_RPC_URL`, or `@BotFather` `/revoke` for `TELEGRAM_BOT_TOKEN`).
2. Update the variables in **Railway -> Service -> Variables** and trigger **Deploy / Apply Changes** so running instances reload the new values.
3. Update external MCP client `Authorization: Bearer ...` headers and operator browsers with the rotated tokens; never share a production `TELEGRAM_BOT_TOKEN` with local machines.

---

## Run & Verification Commands

```bash
npm run setup:devnet                   # Bootstrap Devnet keys, Squads v4 2-of-3 multisig & Vault 0
npm run doctor                         # Environment readiness check (exits 0 with only CoinGecko key)
npm run check:secrets                  # Secret hygiene & client bundle leak scan
npm run scan:history                   # Full git commit history secret scan
npm run verify:clean                   # Isolated HEAD clone clean build, typecheck & test run
npx tsc --noEmit                       # Strict monorepo TypeScript check
npm test                               # Vitest unit tests (math, receipts, health, security, UI)
npm run build --workspace=apps/web     # Production Next.js build (lint + typecheck)
npm run dev:web                        # Local dev console on http://localhost:3000
npm run dev:daemon                     # Local autonomous daemon + transition Telegram bot
npm run dev:mcp                        # Local Streamable HTTP MCP server on port 4001
npm run start:all                      # Combined web + daemon supervisor (0.0.0.0:$PORT + /api/health)
npm run start:mcp                      # Standalone Streamable HTTP MCP runner (0.0.0.0:$PORT + /api/health)
npm run demo:reset                     # Re-settle Devnet demo proposals & top up Vault 0 balances
npm run smoke:coingecko                # Live CoinGecko Analyst SDK + receipt verification
npm run smoke:mcp                      # Automated MCP server tool & receipt://{id} verification
npm run test:e2e --workspace=packages/core  # Live Solana Devnet E2E lifecycle test
```

---

## Honest Limitations

1. **Devnet Feed Mapping:** In Devnet mode, Squads Vault 0 holds Devnet SPL test mints whose spot prices, DEX pool reserves, 7-day OHLCV candles, and security metrics are mapped transparently to live Mainnet CoinGecko liquidity feeds via `policy.config.json` (displayed in the `Devnet-to-Mainnet Feed Mapping` bar). Switching to **Mainnet Read Mode** reads real Mainnet Vault 0 mints directly with zero mapping.
2. **Modeled, Not Realized Execution Savings:** All naive single-shot vs. tranched slippage savings figures on `/` (`Stage 2 Benchmark`) and `/console` are **deterministic modeled estimates** computed by `@vaultguard/core` (`computeSlippage`), not realized swap fills on Devnet DEX pools.
3. **Constant-Product (`x · y = k`) and Pool-Refill Assumptions:** Realizable exit proceeds (`R_i = L_i / 2`) and price impact equations model 50/50 constant-product pools rather than concentrated-liquidity (CLMM) tick distributions, and multi-tranche schedules assume partial pool liquidity and daily volume replenishment (`effectiveDailyVolumeUsd = min(24h, 7d Median)`) between slices.
4. **Onchain Token Holder Data (`beta`):** CoinGecko Onchain / GeckoTerminal top-10 holder concentration, mint authority status, and `gt_score` fields are still beta/evolving across Solana tokens. If any required field is unavailable on a volatile non-exempt token, VaultGuard marks `EXIT_RISK` as `UNVERIFIED` and refuses to draft an autonomous exit instead of guessing.

---

## What Was Built During the Hackathon

- **`packages/core` — Deterministic Financial Engine, Provenance & Squads v4 Client:** Zero-LLM-math AMM liquidity haircut and tranche solver (`packages/core/src/math/`), canonical JSON SHA-256 `DataReceipt` generator, `@coingecko/coingecko-typescript` SDK wrapper with typed `UNAVAILABLE` fallbacks, global rate-limited Solana RPC wrapper (`RpcRateLimiter` + `TtlRouteCache`), `Initiate`-only (`mask = 1`) Squads v4 proposer + simulation guardrail proof (`Unauthorized / 6004`), atomic multi-process `RunStore`, and live `checkSystemHealth`.
- **`apps/web` — Agent Operations Console:** Overview landing showcase (`/`) and operational console (`/console`) featuring Mainnet Read Mode, plain-English single-sentence evaluation banner, 10 interactive `?` glossary tooltips, collapsed-by-default data tables, `Operator Unlock` (`PUBLIC_ACTIONS=readonly|limited|full` + `/api/admin/reset`), per-IP proxy-aware rate limiting, stale-snapshot fallback banners, SHA-256 `DataReceipts` drawer, and `"Powered by CoinGecko API"` attribution.
- **`apps/daemon` — Autonomous Treasury Watcher & Two-Way Telegram Bot:** Interval policy monitor writing atomic JSONL run logs to `RunStore`, deduplicated state-transition Telegram alerts (`BREACH_STARTED`, `PROPOSAL_DRAFTED`, `PROPOSAL_EXECUTED`, `BREACH_CLEARED`), allowlisted two-way slash commands (`/status`, `/news`, `/tranches`, `/proposals`, `/help`), and exclusive `telegram-poller.lock` duplicate-poller guard.
- **`apps/mcp-server` — Agent Tool & Receipt Server:** Streamable HTTP (`0.0.0.0:$PORT/mcp`, `/api/health`, `/llms.txt`) and `stdio` MCP server exposing 6 deterministic treasury tools (`evaluate_treasury_policy`, `simulate_liquidity_tranches`, `draft_squads_rebalance_proposal`, `verify_agent_guardrail`, `list_squads_proposals`, `get_agent_activity`), remote `dryRun` safety guardrails, Bearer token auth, and `receipt://{id}` provenance resources.

---

## Screenshots

1. **Overview Showcase (`/`):**  
   ![VaultGuard Overview](docs/screenshots/landing-overview.png)
2. **Agent Operations Console — Plain-English Summary, Paper vs. Realizable Runway & `?` Tooltips (`/console`):**  
   ![Console Summary and Runway](docs/screenshots/console-summary-runway.png)
3. **Expanded Policy Rules / Tranche Plan & Squads v4 Proposals View:**  
   ![Console Expanded Tables and Proposals](docs/screenshots/console-proposals-guardrail.png)
4. **SHA-256 CoinGecko `DataReceipts` Drawer:**  
   ![CoinGecko DataReceipts Drawer](docs/screenshots/console-receipts-drawer.png)
