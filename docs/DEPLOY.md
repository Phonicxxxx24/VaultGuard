# VaultGuard Production Deployment Guide (Railway)

VaultGuard deploys on **Node `>=20`** (`engines.node` in [`package.json`](../package.json), `.nvmrc` pinned to `24.14.1`) without Dockerfiles using two Railway services from this single repository. Start from [`.env.production.example`](../.env.production.example) (strictly blank placeholders; populate real values inside **Railway -> Service -> Variables**).

---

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

---

### Exact Railway Environment Variables

Configure these in **Railway -> Service -> Variables** (never commit secrets; [`.env.production.example`](../.env.production.example) lists every key with empty values):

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

---

### Generating a Public Domain on Railway

1. Open your Railway Service (`vaultguard-web`, and optionally `vaultguard-mcp`).
2. Go to **Settings -> Networking -> Public Networking -> Generate Domain**.
3. Railway provisions a `*.up.railway.app` TLS domain automatically.
4. Copy the generated domain into `CONSOLE_PUBLIC_URL` (`https://<web-domain>/console`) on Service 1, set `WEB_BASE_URL` (`https://<web-domain>`) on Service 2, and if exposing Service 2 publicly, set `NEXT_PUBLIC_MCP_PUBLIC_URL` (`https://<mcp-domain>/mcp`) on Service 1.

---

### Token Rotation

1. Generate new cryptographically random 32+ byte tokens for `DEMO_TOKEN` and `MCP_DEMO_TOKEN` (or rotate `COINGECKO_PRO_API_KEY`, `SOLANA_RPC_URL`, or `@BotFather` `/revoke` for `TELEGRAM_BOT_TOKEN`).
2. Update the variables in **Railway -> Service -> Variables** and trigger **Deploy / Apply Changes** so running instances reload the new values.
3. Update external MCP client `Authorization: Bearer ...` headers and operator browsers with the rotated tokens; never share a production `TELEGRAM_BOT_TOKEN` with local machines.

---

### Complete Variable Reference

See [`docs/ENV.md`](ENV.md) for every environment variable, default value, and Telegram bot setup walkthrough.
