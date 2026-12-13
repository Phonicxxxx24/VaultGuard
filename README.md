# VaultGuard — Liquidity-Aware Squads v4 Treasury Policy Agent

<img width="1609" height="874" alt="Screenshot 2026-12-11 235142" src="https://github.com/user-attachments/assets/53977be4-eddb-4ddd-906a-2445fad96128" />

> **Track:** Superteam Earn × CoinGecko — **Long Tail: AI Agents with CoinGecko Data**  
> **Stack:** TypeScript (strict), Next.js 15 (App Router), Tailwind CSS, `@coingecko/coingecko-typescript`, `@sqds/multisig` (Squads v4), `@solana/web3.js`, `@solana/spl-token`, `@modelcontextprotocol/sdk`, Zod, Vitest.

Most DAO treasury trackers value tokens on paper (`q × p`) and ignore Solana DEX pool depth. Dumping a large long-tail position into a thin AMM pool destroys operating runway through price impact.

**VaultGuard** audits live **Squads v4 Vault 0** holdings against **CoinGecko Analyst API** DEX pool reserves, 7-day OHLCV median volume, and token security metadata in deterministic TypeScript (`R = L/2`) with SHA-256 `DataReceipt` provenance. When a policy breaches, the agent uses an **`Initiate`-only (`Mask: 1`)** Squads v4 keypair to propose slippage-capped exit tranches onchain while human signers retain full 2-of-2 approval and execution custody.

---

## Live URL & Demo Video

- **Live Web App & Console:** [https://vaultguardweb-production.up.railway.app](https://vaultguardweb-production.up.railway.app) ([Operations Console](https://vaultguardweb-production.up.railway.app/console))
- **Live MCP Server:** [`https://vaultguardmcp-server-production.up.railway.app/mcp`](https://vaultguardmcp-server-production.up.railway.app/mcp) ([`/llms.txt`](https://vaultguardmcp-server-production.up.railway.app/llms.txt))
- **3-Minute Demo Video:** [https://youtu.be/uq8bn0O8bQY](https://youtu.be/uq8bn0O8bQY)
- **Squads v4 Program:** [`SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`](https://explorer.solana.com/address/SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf) · **Market Data:** [CoinGecko API](https://www.coingecko.com/en/api)

---

## Architecture Overview

VaultGuard follows a strict **Monitor → Deterministic Reason → Initiate-Only Act** loop across four workspace packages:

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
│  • Squads v4 Client (Mask 1 Propose + Guardrail Proof) & Atomic RunStore  │
└───────────┬──────────────────────────┬────────────────────────┬───────────┘
            │                          │                        │
            ▼                          ▼                        ▼
┌───────────────────────┐  ┌───────────────────────┐  ┌─────────────────────┐
│ apps/web              │  │ apps/mcp-server       │  │ apps/daemon         │
│ • / Overview          │  │ • POST /mcp (HTTP)    │  │ • Interval Monitor  │
│ • /console Operations │  │ • Stdio Transport     │  │ • Cooldown Dedupe   │
│ • Devnet Sandbox +    │  │ • GET /llms.txt       │  │ • JSONL Run Trace   │
│   Mainnet Read Mode   │  │ • 6 Tools + receipt://│  │ • Optional Telegram │
└───────────────────────┘  └───────────────────────┘  └─────────────────────┘
```

### Why `Mask: 1` + Deterministic Math Matters

- **Zero LLM Math:** Valuation, AMM price impact, runway, concentration excess, and tranche sizing execute in pure TypeScript under `packages/core/src/math/`.
- **Zero Fabricated Market Data:** Every price, pool reserve, security score, and OHLCV candle comes from `@coingecko/coingecko-typescript`, wrapped in a canonical JSON SHA-256 `DataReceipt` (returning typed `UNAVAILABLE` / HTTP `503` on upstream failure).
- **Cryptographic Custody Guardrail:** The AI agent holds **`Permission.Initiate` (`Mask: 1`) ONLY** on Squads v4. Solana rejects any agent attempt to vote or execute (`Unauthorized / 6004`), keeping humans in 2-of-2 control.

---

## Three Ways to Run

**Prerequisites:** Node.js `>= 20`, npm `>= 10`, and a CoinGecko API key (`COINGECKO_PRO_API_KEY`).

### 1. Live URL *(Zero Setup)*

- **Live Operations Console:** [https://vaultguardweb-production.up.railway.app/console](https://vaultguardweb-production.up.railway.app/console)
- **Live MCP Endpoint:** `https://vaultguardmcp-server-production.up.railway.app/mcp` (open read/simulation access; remote write tools force `dryRun: true`)
- Inspect any live Solana Mainnet Squads v4 Multisig PDA in **Mainnet Read Mode**, test the live Devnet sandbox directly (`PUBLIC_ACTIONS=limited`: 1 mutating action/60s, max 3 Active proposals — no password required), and audit SHA-256 `DataReceipt` provenance bundles in the browser.

### 2. Read-Only Local with One CoinGecko Key *(Mainnet Read Mode in 60s)*

Requires **only `COINGECKO_PRO_API_KEY`** — no Solana private keys or Devnet setup needed:

```bash
cp .env.example .env
# Edit .env and set COINGECKO_PRO_API_KEY
npm install
npm run doctor
npm run dev
```

`npm run dev` launches Web Overview & Console (`http://localhost:3000/console`) plus the Streamable HTTP MCP server (`http://localhost:4001/mcp`).

### 3. Full Autonomous Devnet via `setup:devnet`

Bootstraps a live 2-of-3 Devnet Squads v4 multisig (`Initiate`-only `Mask 1` agent + two `Mask 7` human signers), mints test Vault 0 liquidity, creates `policy.config.json`, and writes Devnet vars to `.env`:

```bash
cp .env.example .env
# Edit .env and set COINGECKO_PRO_API_KEY
npm install
npm run setup:devnet
npm run doctor
npm run dev
```

> **Faucet fallback:** If Solana's public Devnet faucet rate-limits during `setup:devnet`, the script prints the `humanSigner1` address—fund `1` Devnet SOL at `https://faucet.solana.com` and re-run `npm run setup:devnet`.

Optional local Devnet / single-service commands (or `make setup`, `make devnet`, `make dev`, `make smoke`, `make check` via [`Makefile`](Makefile)):

```bash
npm run dev:daemon   # Autonomous monitor + JSONL RunStore trace
npm run dev:mcp      # Standalone Streamable HTTP MCP server (port 4001)
npm run dev:web      # Standalone Next.js console (port 3000)
npm run demo:reset   # Re-settle Active Devnet proposals & top up Vault 0 balances
```

---

## Verify It Works in 60 Seconds

- **Mainnet Read Mode (Path 1 or 2):** Open [the live console](https://vaultguardweb-production.up.railway.app/console) (or `http://localhost:3000/console`), switch to **`Mainnet Read Mode`**, paste the verified live Mainnet Squads v4 Multisig PDA **`4rkCCvpqWVoEgyB5ySUPkwFBWPFZhN2jjmoLF2E5SzYo`** (a real 2-of-5 Mainnet multisig with an active `Mask: 1` member onchain), click **`Inspect Mainnet PDA`**, and inspect **Paper vs. Realizable Runway**, the **Hidden Liquidity Haircut**, **`BREACH · EXIT BLOCKED`**, and clickable SHA-256 **`DataReceipts`**.
- **Devnet Guardrail Proof (Path 1 or 3):** On `/console` in **Devnet Live Sandbox**, click **`2. Draft Tranche 1 Proposal`**, then click **`3. Test Agent Self-Approval`** to verify Solana rejects the `Mask 1` agent with `Unauthorized (6004)`—and optionally click **`Demo 2/2 Human Approve & Execute`** to settle onchain.

---

## Environment Variables

[`.env.example`](.env.example) stays minimal with just `COINGECKO_PRO_API_KEY` and `COINGECKO_ENV`. Every optional setting uses safe defaults or is populated by `npm run setup:devnet` (full reference in [`docs/ENV.md`](docs/ENV.md); production template in [`.env.production.example`](.env.production.example)):

| Group | Key Variables | Purpose / Default |
| :--- | :--- | :--- |
| **Core Market Data** | `COINGECKO_PRO_API_KEY` *(secret)*, `COINGECKO_ENV` (`pro`) | Required for `@coingecko/coingecko-typescript` SDK calls. |
| **Ports & Storage** | `PORT`, `WEB_PORT` (`3000`), `MCP_PORT` (`4001`), `DATA_DIR` (`./data/runtime`) | HTTP port binding and atomic `RunStore` JSONL directory. |
| **Solana RPC** | `SOLANA_RPC_URL` *(secret if keyed)*, `SOLANA_ACTIVE_MODE` | Optional RPC override (`devnet`/`mainnet` defaults) & optional mainnet read lock. |
| **Devnet Sandbox** | `SQUADS_DEVNET_MULTISIG_PDA`, `SQUADS_DEVNET_VAULT_PDA`, `DEVNET_*_MINT`, `AGENT_PROPOSER_SECRET_KEY`, `DEMO_SIGNER_*_SECRET_KEY` | Auto-generated by `npm run setup:devnet` (server-side only). |
| **Optional / Hosted** | `PUBLIC_ACTIONS`, `TRUST_PROXY`, `DEMO_TOKEN`, `MCP_DEMO_TOKEN`, `WEB_BASE_URL`, `TELEGRAM_*` | Public demo locks, Railway proxy headers & optional two-way Telegram alerts ([`docs/ENV.md`](docs/ENV.md), [`docs/DEPLOY.md`](docs/DEPLOY.md)). |

---

## How CoinGecko API is Used

All market intelligence uses the official **`@coingecko/coingecko-typescript`** SDK (`packages/core/src/coingecko/`) with typed error handling (`RateLimitError`, `AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `APIError`) and TTL caching (`60s` prices/pools, `300s` token info/OHLCV):

| Capability | Verified SDK Method | Policy / Math Usage |
| :--- | :--- | :--- |
| **Multi-Token Spot Prices** | `client.onchain.simple.networks.tokenPrice.getAddresses` | Paper valuation (`q_i · p_i`) & `PRICE_DIVERGENCE` baseline |
| **Top Solana DEX Pools** | `client.onchain.networks.tokens.pools.get` | Deepest valid pool `reserve_in_usd` (`R_i = L_i/2`), 24h volume, pool spot price |
| **Token Security & Metadata** | `client.onchain.networks.tokens.info.get` & `tokens.getAddress` | `EXIT_RISK` guardrail (`gt_score`, active mint authority, top-10 holder %) |
| **Pool OHLCV & Volatility** | `client.onchain.networks.pools.ohlcv.getTimeframe` | 7-day realized volatility & `medianDailyVolume7d` (`min(24h, 7d Median)` cap) |

- **Wash-Trade & Divergence Protections:** `effectiveDailyVolumeUsd = min(poolVolume24hUsd, medianDailyVolume7dUsd)`, and `PRICE_DIVERGENCE` halts auto-drafting if spot and deepest DEX pool prices diverge beyond `maxSpotPoolDivergencePct` (`5%`).
- **SHA-256 `DataReceipt`s & Attribution:** Every response is hashed via canonical JSON into a `DataReceipt` (`id`, `endpoint`, `params`, `fetchedAtUtc`, `summaryValue`, `sha256`), with visible **"Powered by CoinGecko API"** attribution linking to [CoinGecko API](https://www.coingecko.com/en/api) across `/`, `/console`, MCP outputs, and alerts.

---

## How Solana is Used

VaultGuard integrates natively with **Squads v4 (`SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`)** via `@sqds/multisig`, `@solana/web3.js`, and `@solana/spl-token` (`packages/core/src/solana/`):

1. **`Permission.Initiate` (`Mask: 1`) Guardrail:** `setup:devnet` creates a 2-of-3 multisig (`Mask: 7` humans, `Mask: 1` agent). `/api/evaluate` verifies `permissions.mask === 1` directly from chain state, and `proveInitiateOnlyGuardrail()` proves `proposalApprove` fails in simulation with `Unauthorized (6004)`.
2. **Two-Step Proposal + SPL Memo Proof:** On breach, the agent runs `multisig.rpc.vaultTransactionCreate` (Tranche 1 transfer + `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` embedding `VG|T1/N|RECEIPT:<sha256_16>`) followed by `multisig.rpc.proposalCreate`.
3. **Devnet Live + Mainnet Read Mode:** Devnet maps test mints transparently to Mainnet CoinGecko feeds via `policy.config.json`; Mainnet Read Mode inspects real Mainnet Vault 0 (`TOKEN_PROGRAM_ID` + `TOKEN_2022_PROGRAM_ID`) balances and builds an unsigned `TransactionMessage` preview with zero private keys.
4. **RPC Rate-Limit Guard & Squads UI Inspection:** `createSolanaConnection()` serializes bursts (`RpcRateLimiter`, max 2 concurrent, 200ms spacing, `Retry-After` backoff). Inspect Devnet multisigs in **[backup.app.squads.so](https://backup.app.squads.so)** with Custom RPC `https://api.devnet.solana.com` (*never* legacy `devnet.squads.so`).

---

## MCP Client Setup (Agentic Integration)

`apps/mcp-server` exposes Streamable HTTP (`POST/GET/DELETE /mcp`), `GET /llms.txt`, `GET /api/health`, and `stdio` transport with **6 tools** (`evaluate_treasury_policy`, `simulate_liquidity_tranches`, `draft_squads_rebalance_proposal`, `verify_agent_guardrail`, `list_squads_proposals`, `get_agent_activity`) plus `receipt://{id}` resources.

**Hosted MCP (`https://vaultguardmcp-server-production.up.railway.app/mcp`) or Local (`http://localhost:4001/mcp`):**

```json
{
  "mcpServers": {
    "vaultguard": {
      "type": "http",
      "url": "https://vaultguardmcp-server-production.up.railway.app/mcp"
    }
  }
}
```

Local stdio config (`npm run stdio --workspace=apps/mcp-server`) and sample prompts are copy-ready inside the console's **`Connect AI Chatbot (MCP)`** drawer.

---

## Deploy on Railway

Deploy from this repo on **Node `>=20`** (`.nvmrc`: `24.14.1`) with zero Dockerfiles using [`.env.production.example`](.env.production.example):

- **Service 1 (`vaultguard-web`):** Build `npm ci && npm run build --workspace=apps/web`, start `npm run start:all`, mount a volume at `/data` (`DATA_DIR=/data`), and set healthcheck to `/api/health?lite=1`.
- **Service 2 (`vaultguard-mcp`, optional):** Build `npm ci`, start `npm run start:mcp`, set `WEB_BASE_URL=https://<your-web-domain>` so `get_agent_activity` reads `/api/runs`, and healthcheck `/api/health?lite=1`.
- Set `PUBLIC_ACTIONS=readonly`, `TRUST_PROXY=true`, `DEMO_TOKEN`, and `MCP_DEMO_TOKEN` in Railway Variables — see full steps, domain setup, token rotation, and optional Telegram polling rules in **[`docs/DEPLOY.md`](docs/DEPLOY.md)** and **[`docs/ENV.md`](docs/ENV.md)**.

---

## Run & Verification Commands

```bash
npm run doctor                             # Environment & live CoinGecko/Solana RPC readiness check
npm run check:secrets                      # Secret hygiene & .next/static bundle leak scan
npm run scan:history                       # Full git commit history secret scan
npm run verify:clean                       # Clean HEAD clone build, typecheck & test check
npx tsc --noEmit                           # Strict monorepo TypeScript check
npm test                                   # Vitest unit tests across all workspaces
npm run build --workspace=apps/web         # Production Next.js build (lint + typecheck)
npm run smoke:coingecko                    # Live CoinGecko Analyst SDK + DataReceipt verification
npm run smoke:mcp                          # Automated MCP server tools & receipt://{id} check
npm run test:e2e --workspace=packages/core # Live Solana Devnet Squads v4 E2E test
```

---

## Honest Limitations

1. **Devnet Feed Mapping:** Devnet Squads Vault 0 holds Devnet SPL test mints whose spot prices, DEX reserves, 7-day OHLCV, and security fields map transparently to live Mainnet CoinGecko feeds via `policy.config.json`; Mainnet Read Mode reads real Mainnet mints directly.
2. **Modeled, Not Realized Savings:** Naive vs. tranched slippage savings on `/` and `/console` are deterministic estimates computed by `@vaultguard/core` (`computeSlippage`), not live DEX swap fills.
3. **Constant-Product (`x · y = k`) & Refill Model:** Realizable proceeds (`R_i = L_i/2`) model 50/50 constant-product pools rather than CLMM ticks and assume liquidity and daily volume recover (`min(24h, 7d Median)`) between tranche windows.
4. **Fail-Closed Beta Holder Telemetry:** When CoinGecko Onchain top-10 holder %, mint authority, or `gt_score` fields are missing for a volatile token, VaultGuard flags `EXIT_RISK` as `UNVERIFIED` and blocks auto-drafting instead of guessing.

---

## What Was Built During the Hackathon *(Dec 6–13, 2026)*

VaultGuard was built from scratch starting **December 6, 2026** (100% built within the December 1+ hackathon window):

- **`packages/core`:** Deterministic AMM liquidity/tranche engine, SHA-256 `DataReceipt` provenance, `@coingecko/coingecko-typescript` SDK integration, rate-limited Solana RPC + Squads v4 `Mask: 1` proposer & `Unauthorized (6004)` proof, atomic `RunStore`, and health probes.
- **`apps/web`:** Overview (`/`) and Agent Operations Console (`/console`) with Mainnet Read Mode, plain-English summary banner, 10 `?` tooltips, collapsible tables, `Operator Unlock`, proxy-aware rate limiting, stale-snapshot banners, and CoinGecko attribution.
- **`apps/daemon` & `apps/mcp-server`:** Autonomous cooldown-deduplicated daemon with JSONL trace & optional two-way Telegram bot, plus Streamable HTTP (`/mcp`, `/llms.txt`) and `stdio` MCP server exposing 6 deterministic tools and `receipt://{id}` resources.

---

## Screenshots

*(Overview showcase appears at the top; below are live captures from the deployed Railway console.)*

1. **Devnet Operations Console — Mask 1 Guardrail, Plain-English Summary & Liquidity Haircut:**  
   ![Devnet Console Runway and Haircut](docs/screenshots/console-devnet-runway.png)
2. **Mainnet Read Mode — Live Audit of 2-of-5 Squads v4 Multisig (`4rkCCvpq...`):**  
   ![Mainnet Read Mode Liquidity Audit](docs/screenshots/console-mainnet-read-mode.png)
3. **SHA-256 CoinGecko & Solana `DataReceipts` Provenance Drawer:**  
   ![CoinGecko DataReceipts Drawer](docs/screenshots/console-receipts-drawer.png)
