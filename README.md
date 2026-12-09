# VaultGuard — Liquidity-Aware Squads v4 Treasury Policy Agent

> **Track:** Superteam Earn × CoinGecko — **Long Tail: AI Agents with CoinGecko Data**
> **Stack:** TypeScript (strict), Next.js 15 (App Router), Tailwind CSS, `@coingecko/coingecko-typescript`, `@sqds/multisig` (Squads v4), `@solana/web3.js`, `@solana/spl-token`, `@modelcontextprotocol/sdk`, Zod, Vitest.

VaultGuard is an autonomous **Solana Squads v4 treasury policy agent** that prevents DAOs from mistaking paper token balances (`q × p`) for real operating runway. Using live **CoinGecko Analyst API** prices, Solana DEX pool reserves, 7-day OHLCV median volume, and token security metadata, VaultGuard computes **Liquidity-Adjusted Realizable Runway**, enforces deterministic risk guardrails, and autonomously drafts **slippage-capped exit tranches** via an **`Initiate`-only** Squads v4 multisig agent keypair.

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

## Getting Started (3 Setup Paths)

Choose the path that matches how you want to inspect or run VaultGuard:

### (a) Live Hosted Console *(Zero Setup)*
- **Live Operations Console:** `[TBD — Add Live Deployed URL]`
- Inspect any real Solana Mainnet Squads v4 Multisig PDA in **Mainnet Read Mode**, or inspect pre-bootstrapped Devnet read-only views and SHA-256 `DataReceipt` provenance bundles directly in the browser. *(Hosted production deploys run with `PUBLIC_ACTIONS=readonly` and `TRUST_PROXY=true`; see [`docs/ENV.md`](docs/ENV.md) and [`.env.production.example`](.env.production.example).)*

### (b) Read-Only Local with One Key *(Mainnet Read Mode in 60s)*
Requires **only `COINGECKO_PRO_API_KEY`** — no Solana private keys or Devnet setup needed:

```bash
cp .env.example .env
# Edit .env and paste your COINGECKO_PRO_API_KEY=...
npm install
npm run doctor   # Verifies 1-key Mainnet Read Mode readiness (exits 0)
npm run dev:web  # Launches http://localhost:3000/console
```

Switch to **Mainnet Read Mode** on `/console` and paste any Mainnet Squads v4 Multisig PDA. Devnet-only mutation buttons display clear `run setup:devnet` guidance instead of errors.

### (c) Full Autonomous Devnet Sandbox via `setup:devnet`
Bootstraps a live 2-of-3 Devnet Squads v4 multisig (`Initiate`-only Mask 1 agent + two Mask 7 human signers), mints test Vault 0 liquidity, creates `policy.config.json`, and writes all Devnet vars to `.env`:

```bash
cp .env.example .env
# Paste COINGECKO_PRO_API_KEY=... in .env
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

For every optional variable, port precedence (`PORT` → `WEB_PORT`/`MCP_PORT` → `3000`/`4001`), and `TRUST_PROXY` hosting requirements (`true` behind reverse proxies, `false` locally), see **[`docs/ENV.md`](docs/ENV.md)**.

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
- **Attribution:** Displayed across the console header, receipt drawer, MCP responses, and Telegram alerts linking to [CoinGecko API](https://www.coingecko.com/en/api).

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

`apps/mcp-server` exposes a Streamable HTTP endpoint (`POST/GET/DELETE /mcp`), a plain-text discovery manifest (`GET /llms.txt`), a health check (`GET /health`), and a local `stdio` transport (`npm run stdio --workspace=apps/mcp-server`).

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

## Verification & Test Commands

```bash
npm run doctor                         # Environment readiness check (exits 0 with only CoinGecko key)
npm run check:secrets                  # Secret hygiene & client bundle leak scan
npx tsc --noEmit                       # Strict monorepo TypeScript check
npm test                               # Vitest unit tests (math vectors, SHA-256 receipts, RPC limiter, Telegram)
npm run build                          # Production build across workspaces (including Next.js lint + typecheck)
npm run smoke:coingecko                # Live CoinGecko Analyst SDK + receipt verification
npm run smoke:mcp                      # Automated MCP server tool & receipt://{id} verification
npm run test:e2e --workspace=packages/core  # Live Solana Devnet E2E lifecycle test
```

---

## Screenshots & Demo Video

- **3-Minute Demo Video:** `[TBD — Add Demo Video URL Here]`
- **Screenshot 1 — Agent Operations Console (Paper vs. Realizable Runway & Policy Rules):** `[TBD — docs/screenshots/console-overview.png]`
- **Screenshot 2 — Onchain Initiate-Only Guardrail Proof & Squads v4 Proposals:** `[TBD — docs/screenshots/guardrail-proposals.png]`
- **Screenshot 3 — CoinGecko SHA-256 DataReceipts Drawer & MCP Connect Drawer:** `[TBD — docs/screenshots/receipts-mcp.png]`
- **Screenshot 4 — Two-Way Telegram Alerts & Command Queries:** `[TBD — docs/screenshots/telegram-bot.png]`
