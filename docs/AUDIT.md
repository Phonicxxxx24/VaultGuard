# VaultGuard Repository Audit (Updated After Part 7)

**Audit Date:** 2026-12-09 UTC  
**Scope:** Part 1 baseline audit updated across Parts 2–7 (`A1`–`A11`, `B1`–`B6`, `C1`–`C4`, `D1`–`D3`, `G1`–`G2`, ENV Simplification, Part 6 Replaced `F1`/`F2` N/A/`R1`–`R5`/`F3`, and Part 7 `E1`/`H1`).

## Fix Plan Legend (Parts 2–7)

- **Part 2 (`A1`–`A11`):** Core math/policy/receipts, CoinGecko & Solana RPC `UNAVAILABLE` stale fallback, `globalThis` limiter/cache hygiene, guardrail proof details, Explorer helper, Mainnet Read Mode validation/UI, Stage 2 benchmark fix.
- **Part 3 (`B1`–`B6`):** Multi-process `RunStore` + `DATA_DIR` atomic persistence, `PUBLIC_ACTIONS` / `x-demo-token` / Operator Unlock / `/api/admin/reset`, web per-IP rate limit + proxy handling, MCP `dryRun` & proxy rate limit, CoinGecko failing-client fallback + test, `SOLANA_RPC_URL` & `check:secrets` hardening.
- **Part 4 (`C1`–`C4`):** Daemon Telegram state-transition alerts & persisted alert state, compact alert formatting, `TELEGRAM_ALLOWED_CHAT_IDS` + unit test, duplicate-poller guard (`TELEGRAM_POLLING_ENABLED` + lockfile).
- **Part 5 (`D1`–`D3`, `G1`–`G2`):** Git repository initialization, `.gitattributes`, `package-lock.json` committed, `scan:history` over full git history, cross-platform `verify:clean`, idempotent `setup:devnet`, `doctor` with live RPC & CoinGecko reachability/auth checks.
- **Part 6 (`F1`, `R1`–`R5`, `F3`, `F2` N/A Railway):** `/api/health` on web and MCP, combined `start:all` supervisor and `start:mcp` listener (`0.0.0.0:$PORT`), `DATA_DIR` volume auto-creation, `.env.production.example` empty placeholders, pinned Node `24.x` (`.nvmrc` + `engines`), and Railway deployment docs.
- **Part 7 (`E1`, `H1`):** `README.md` full sections + honest limitations + manual links/screenshot slots, `"Powered by CoinGecko API"` on `/` and `/console`, console top plain-English summary banner, 10 `?` tooltips, collapsed-by-default tables, zero neon/gradients.

---

## Audit Matrix

| ID | PASS/FAIL/PARTIAL | evidence | which part (2-7) fixes it |
| :--- | :--- | :--- | :--- |
| A1 | PASS | `packages/core/src/types.ts:138` (`RuleStatusSchema` includes `EXEMPT`); `packages/core/src/math/policy.ts:19-39,105-128` emits `EXIT_RISK` `EXEMPT` with visible reason and `mintAuthority`/`top10`/`gtScore` numbers for `SOL` and stablecoins; `packages/core/src/coingecko/marketData.ts:821-838` fetches `fetchSolanaTokenInfo` for stablecoins; `apps/web/src/components/PolicyRulesPanel.tsx:35-38,185-225` renders `EXEMPT` badge & numbers. Verified in `packages/core/test/math.test.ts` (`A1`) and live `/api/evaluate` (`exempt=2`). | Fixed (Part 2) |
| A2 | PASS | `packages/core/src/types.ts:138,223` (`UNVERIFIED`, `EXIT_RISK_UNVERIFIED`); `packages/core/src/math/policy.ts:192-243` emits `UNVERIFIED` and blocks exit when any of `mintAuthorityActive`, `top10HolderPercent`, or `gtScore` is missing; `packages/core/src/math/tranches.ts:104-109` & `packages/core/src/engine.ts:499-550` block drafting. Verified in `packages/core/test/math.test.ts` (`A2`). | Fixed (Part 2) |
| A3 | PASS | `packages/core/src/solana/connection.ts:19-34,244-272` (`SolanaRpcUnavailableError`), `packages/core/src/engine.ts:181-208,390-427`, `apps/web/src/lib/apiCache.ts:19-83` (`lastGood` store), `apps/web/src/app/api/evaluate/route.ts:27-60,159-182`, and `apps/web/src/app/api/proposals/route.ts:89-125` return HTTP `503` typed `UNAVAILABLE` with `Retry-After` / `retryAfterMs` and `stale: true` last-good snapshot (never bare `500`). `apps/web/src/app/console/page.tsx:168-193`, `RunwayRealityCard.tsx:55-103`, and `ProposalsList.tsx:89-119` display stale banner without crashing. Verified in `apps/web/test/part2Web.test.ts` (stubbed failing RPC & CoinGecko) and live bad `SOLANA_RPC_URL` server checks (`503`, `stale=true`). | Fixed (Part 2) |
| A4 | PASS | `packages/core/src/solana/connection.ts:152-177` stores `RpcRateLimiter` map on `globalThis.__vaultguardRpcEndpointLimiters`; `apps/web/src/lib/apiCache.ts:108-137` stores `TtlRouteCache` on `globalThis.__vaultguardApiCacheState`; `apps/web/src/app/api/evaluate/route.ts:96-99` keys by `${mode}:${resolvedPda}:${resolvedBurn}:${includeOhlcv}:${policyHash}`; `/api/proposals/route.ts:57` keys by `${mode}:${targetPubkey}:${limit}`. Verified in `packages/core/test/part2Core.test.ts` (`A4`) and `apps/web/test/part2Web.test.ts` (`A4`). | Fixed (Part 2) |
| A5 | PASS | `packages/core/src/solana/guardrailProof.ts:25-120,192-235` (`extractRejectionDetails`, `buildGuardrailRejectionSummary`) parses actual `programId` from logs, `errorCode`, `errorName`, `preflightUsed`, and `rejectedInPreflight`; `apps/web/src/components/AgentTraceConsole.tsx:266-329` and `apps/web/src/app/console/page.tsx:440-462` render `rejectionSummary` & parsed log fields. Verified in `packages/core/test/part2Core.test.ts` (`A5`) and `apps/web/test/part2Web.test.ts`. | Fixed (Part 2) |
| A6 | PASS | Unified `explorerUrl(kind, id, mode)` in `packages/core/src/solana/connection.ts:348-364` and `apps/web/src/lib/formatters.ts:74-90` appends `?cluster=devnet` only in `devnet` mode with zero custom RPC URLs; `squadsClient.ts:242` uses `explorerUrl`; `AgentTraceConsole.tsx:397` preserves `entry.mode ?? mode`; all `target="_blank"` links include `rel="noopener noreferrer"`. Verified in `part2Core.test.ts` and `part2Web.test.ts`. | Fixed (Part 2) |
| A7 | PASS | `apps/web/src/components/AgentTraceConsole.tsx:188-212` disables `"3. Test Agent Self-Approval"` (`disabled={mode !== 'devnet' \|\| isTestingGuardrail \|\| activeProposalTxIndex === null}`) with tooltip requiring an Active proposal first. Verified in `apps/web/test/part2Web.test.ts`. | Fixed (Part 2) |
| A8 | PASS | `packages/core/src/solana/vaultReader.ts:62,143-267` captures `slot`, `vault`, sorted `tokenAccounts`, and `chainReceipt` (`solana.rpc.vaultRead`, SHA-256); `engine.ts:212-385`, `liquidity.ts:7-187`, `policy.ts:55-286` attach input receipt IDs across totals, weights, haircut, runway, rules, and tranches; `RunwayRealityCard.tsx:146-352` and `PolicyRulesPanel.tsx:327-350` render clickable receipt chips. Verified in `math.test.ts`, `part2Core.test.ts`, and `part2Web.test.ts`. | Fixed (Part 2) |
| A9 | PASS | `packages/core/src/types.ts:81-82`, `engine.ts:276-309`, and `math/policy.ts:252-279` log spot price + timestamp, pool price + timestamp, and `poolAddr` in `PRICE_DIVERGENCE` findings for both `PASS` and `BLOCKED`. Verified in `packages/core/test/math.test.ts` (`A8 & A9`) and live `/api/evaluate`. | Fixed (Part 2) |
| A10 | PASS | `apps/web/src/lib/stage2Benchmark.ts:1-69`, `apps/web/src/app/page.tsx:1-9`, and `apps/web/src/components/LandingShowcase.tsx:129-132` dynamically compute the 6-tranche `TOKEN-X` benchmark from `@vaultguard/core` (`$3,139.81` saved) and label it `"Benchmark (synthetic example, modeled)"`, removing the stale static Stage 2 benchmark figure. Verified in `math.test.ts` (`A10`) and `part2Web.test.ts`. | Fixed (Part 2) |
| A11 | PASS | `packages/core/src/solana/squadsClient.ts:146-179` (`fetchSquadsMultisigAccount`) and `engine.ts:163-170` throw `SolanaConfigError` (`400`) on missing, invalid base58, or non-Squads addresses (never `500`); `AgentTraceConsole.tsx:171-212` and `ProposalsList.tsx:332-343` disable mutation controls with `"Read-only on Mainnet"`. Verified in `part2Core.test.ts` (`A11`) and `part2Web.test.ts` (`A11`). | Fixed (Part 2) |
| B1 | PASS | `packages/core/src/storage/runStore.ts:191-523` implements `RunStore` + `resolveDataDir` (`DATA_DIR` env, atomic temp-file+`fsyncSync`+rename writes, `O_EXCL` lockfile with PID/timestamp stale recovery); migrated `apps/daemon/src/index.ts:70-79` & `telegramBot.ts:86-92`, `apps/mcp-server/src/receiptStore.ts:12-65`, `apps/mcp-server/src/index.ts:131,246-258`, `apps/mcp-server/src/tools.ts:36-46`, `apps/web/src/lib/apiCache.ts:36-135,163-220`, `apps/web/src/lib/proposalEnrichment.ts:16-62`, and `apps/web/src/app/api/runs/route.ts:19-33`. Verified in `packages/core/test/part3Core.test.ts` (`B1`) and `apps/web/test/part3Web.test.ts` (`B5`). | Fixed (Part 3) |
| B2 | PASS | `apps/web/src/lib/operatorAuth.ts:27-269` implements `PUBLIC_ACTIONS` (`readonly` in production, `full` otherwise), constant-time SHA-256 + `timingSafeEqual` `x-demo-token` verification, plain-HTTP rejection in production except localhost (`403 HTTPS_REQUIRED`), and `limited` global 60s throttle (`RunStore`) + 3 Active proposal cap; gated `apps/web/src/app/api/{propose,test-guardrail,signers/execute,notify/test}/route.ts`, added `apps/web/src/app/api/operator/route.ts` and `apps/web/src/app/api/admin/reset/route.ts` (via `packages/core/src/solana/demoReset.ts`), and added `<input type="password">` Operator Unlock popover + disabled `readonly` tooltips in `TreasuryStatusHeader.tsx:228-336`, `AgentTraceConsole.tsx:180-250`, and `ProposalsList.tsx:338-348`. Verified in `apps/web/test/part3Web.test.ts` (`B2`) and live `next start` (`403` on `/api/propose` in prod). | Fixed (Part 3) |
| B3 | PASS | `apps/web/src/lib/rateLimit.ts:20-169` implements `globalThis.__vaultguardWebRateLimiter` (`WebIpRateLimiter`) and `parseTrustProxyConfig`/`getClientIpFromRequest` (ignores `X-Forwarded-For` unless `TRUST_PROXY` enabled, reads rightmost proxy hop otherwise); enforced across all routes in `apps/web/src/app/api/{evaluate,proposals,runs,propose,test-guardrail,signers/execute,notify/test,operator,admin/reset}/route.ts`. Verified in `apps/web/test/part3Web.test.ts` (`B3`). | Fixed (Part 3) |
| B4 | PASS | `apps/mcp-server/src/index.ts:72-205,222-240` enforces Bearer `MCP_DEMO_TOKEN` (`401` otherwise), `app.set('trust proxy', ...)` + `extractMcpClientIp` rightmost-hop rate limiting (`429`), and passes `{ isRemoteTransport, hasValidBearerToken }` to `createVaultGuardMcpServer`; `apps/mcp-server/src/tools.ts:351-362,438-467` forces `dryRun=true` on remote `draft_squads_rebalance_proposal` & `verify_agent_guardrail` without valid bearer token and exposes no raw CoinGecko passthrough. Verified in `apps/mcp-server/test/part3Mcp.test.ts` (`B4`) and `npm run smoke:mcp`. | Fixed (Part 3) |
| B5 | PASS | `packages/core/src/coingecko/client.ts:26-28` (`setCoinGeckoClientOverride`) and `marketData.ts:789-929` return typed `UNAVAILABLE` on missing/401/403/429 CoinGecko failures; `apps/web/src/lib/apiCache.ts:36-135` persists `last-good-evaluate.json` + `last-good-proposals.json` to `RunStore` so `apps/web/src/app/api/evaluate/route.ts:30-68` serves `503 UNAVAILABLE` with `stale: true` and `lastGoodAtUtc` across restarts. Verified with stubbed failing clients in `packages/core/test/part3Core.test.ts` (`B5`) and `apps/web/test/part3Web.test.ts` (`B5`). | Fixed (Part 3) |
| B6 | PASS | `.env.example:1-34` includes empty `SOLANA_RPC_URL=` plus `DATA_DIR=`, `PUBLIC_ACTIONS=`, `DEMO_TOKEN=`, `TRUST_PROXY=false`; `packages/core/src/solana/connection.ts:253-286` reads `SOLANA_RPC_URL` & scrubs URLs/tokens via `sanitizeRpcErrorText`; `apps/web/src/lib/serverContext.ts:73-120` & `apps/mcp-server/src/tools.ts:69-89` sanitize errors before HTTP/MCP output; `scripts/check-secrets.ts:14-43,241-355` checks `TELEGRAM_BOT_TOKEN`, `MCP_DEMO_TOKEN`, `DEMO_TOKEN`, `OPERATOR_TOKEN`, `SOLANA_RPC_URL` and flags keyed RPC URLs & Telegram tokens. Verified in `packages/core/test/part3Core.test.ts` (`B6`) and `npm run check:secrets`. | Fixed (Part 3) |
| C1 | PASS | `apps/daemon/src/alerts.ts:61-271` (`processDaemonAlertTransitions`) reads/persists `AlertTransitionState` in `RunStore` (`alert-state.json`) and emits alerts ONLY on genuine transitions (`PROPOSAL_EXECUTED`, `PROPOSAL_DRAFTED`, `BREACH_STARTED`, `BREACH_CLEARED`), strictly suppressing `SKIPPED_COOLDOWN`, repeat identical states, and transient `UNAVAILABLE`/`ERROR` cycles; wired across all daemon outcomes in `apps/daemon/src/index.ts:123-395` plus web alert-state sync in `propose/route.ts:169-182` and `signers/execute/route.ts:304-316`. Verified in `apps/daemon/test/part4Daemon.test.ts` (`C1`). | Fixed (Part 4) |
| C2 | PASS | `packages/core/src/notify/telegram.ts:146-228` (`formatCompactTelegramAlert`, `getConsolePublicUrl`) formats compact notifications with `policyStatus`, Paper vs. Realizable USD, Stable Runway, `"N receipts, bundle <short hash>"` (no raw receipt ID wall), Console + Explorer links, and CoinGecko attribution; used across `apps/daemon/src/alerts.ts:92-241`, `apps/daemon/src/telegramBot.ts:143-147` (`formatReceiptFooter`), `apps/web/src/app/api/propose/route.ts:149-167`, and `apps/web/src/app/api/signers/execute/route.ts:286-302`. Verified in `packages/core/test/telegram.test.ts` (`C2`) and `apps/daemon/test/part4Daemon.test.ts`. | Fixed (Part 4) |
| C3 | PASS | `apps/daemon/src/telegramBot.ts:342-393` (`parseAllowedTelegramChatIds`, `processTelegramUpdate`) strictly enforces `TELEGRAM_ALLOWED_CHAT_IDS` CSV allowlist for every command (`/help`, `/start`, `/status`, `/news`, `/tranches`, `/proposals`, unknown) and rejects unauthorized or empty-allowlist chats. Verified in `apps/daemon/test/part4Daemon.test.ts` (`C3`). | Fixed (Part 4) |
| C4 | PASS | `apps/daemon/src/telegramBot.ts:427-720` adds `isTelegramPollingEnabled` (`TELEGRAM_POLLING_ENABLED`), exclusive `O_EXCL` PID+timestamp lockfile `telegram-poller.lock` (`acquireTelegramPollingLock` with dead-PID/expired-timestamp stale recovery and heartbeat refresh), and immediate fail-fast on duplicate lock or Telegram HTTP `409 Conflict`; `.env.example:35-42` and `telegramBot.ts:593-597` document using separate `TELEGRAM_BOT_TOKEN` values for dev and prod. Verified in `apps/daemon/test/part4Daemon.test.ts` (`C4`). | Fixed (Part 4) |
| D1 | PASS | `package.json:16` (`"scan:history": "tsx scripts/scan-history.ts"`) and `scripts/scan-history.ts:1-203` stream `git log --all -p` (plus `gitleaks`/`trufflehog` when installed) checking CoinGecko keys, secret keys, PEM headers, keyed RPC URLs, and Telegram tokens without rewriting history. Verified via `npm run scan:history` (`0 secret findings` across full commit history). | Fixed (Part 5) |
| D2 | PASS | `.gitignore:1-19` covers `.env`, `.env.*`, `keys/`, `*.keypair.json`, `data/runtime/`, `.next/`, `node_modules/`, `policy.config.json`, `*.tsbuildinfo`; `.gitattributes:1` enforces `* text=auto eol=lf`; initialized local git repository (`main`) and committed clean baseline including `package-lock.json` (`git ls-files` verified by `check:secrets`). | Fixed (Part 5) |
| D3 | PASS | `package.json:17` (`"verify:clean": "tsx scripts/verify-clean.ts"`) and `scripts/verify-clean.ts:1-151` clone `HEAD` into an isolated temp directory with sanitized env (`VAULTGUARD_SKIP_DOTENV=1`) and run `npm ci`, `npm run check:secrets`, `npx tsc --noEmit`, `npm test`, and `npm run build --workspace=apps/web` cross-platform. Verified exit `0` against `HEAD`. | Fixed (Part 5) |
| E1 | PARTIAL | PASS: `README.md:6-9` (`What It Is` 3 sentences), `55-95` (`Three Ways to Run`: live URL, read-only local 1-key, full Devnet `setup:devnet`), `98-110` (`Environment Variables`), `113-130` (`How CoinGecko API is Used`), `133-159` (`How Solana is Used`), `283-303` (`Run & Verification Commands`), `307-313` (`Honest Limitations`: Devnet feed mapping, modeled vs realized savings, constant-product + pool-refill assumptions, holder data beta), `316-322` (`What Was Built During the Hackathon`), `12-16` & `325-334` (live URL / demo video / screenshot slots); `"Powered by CoinGecko API"` linking to `https://www.coingecko.com/en/api` verified on `/` (`apps/web/src/components/LandingShowcase.tsx:288-294,339-345,718-724`) and `/console` (`apps/web/src/components/TreasuryStatusHeader.tsx:219-226,825-831`, `apps/web/src/app/console/page.tsx:926-934`, `apps/web/src/components/DataReceiptsDrawer.tsx:196-202`) and tested in `apps/web/test/part7Ui.test.ts`. MANUAL REMAINING: author to paste deployed Live URL (`README.md:14`), Demo Video URL (`README.md:15`), and capture/save the 4 `docs/screenshots/*.png` images (`README.md:327-334`) manually. | Part 7 (docs done; manual deploy URL/video/screenshots remain) |
| F1 | PASS | `packages/core/src/storage/healthCheck.ts:10-49,153-216` (`HEALTH_PROBE_CACHE_TTL_MS=45_000`, `getProcessHealthLite`, `checkSystemHealth`), `apps/web/src/app/api/health/route.ts:9-55`, and `apps/mcp-server/src/index.ts:207-255` cache dependency checks (`store`, `coinGecko`, `rpc`) for 45s in memory and support `?lite=1` returning only `{ status, version, uptimeSeconds }` (recommended Railway Healthcheck Path in `README.md:236,242`). Verified in `packages/core/test/part6Health.test.ts` (fake-timer 45s cache test), `apps/web/test/part6HealthWeb.test.ts`, and `apps/mcp-server/test/part6bMcp.test.ts`. | Fixed (Part 6 / 6b) |
| F2 | N/A (Railway) | Dockerfiles, `docker-compose.yml`, and Caddy skipped per Part 6 Railway replacement; Railway equivalents implemented via `.nvmrc:1` (`24.14.1`), `package.json:11-14` (`"node": ">=20"`), `.env.production.example:1-49` (blank placeholders), and `/data` `DATA_DIR` volume support. | N/A (Replaced by Part 6 Railway) |
| R1 | PASS | `package.json:30` (`"start:all": "tsx scripts/start-all.ts"`) and `scripts/start-all.ts:32-138` spawn `next start -H 0.0.0.0 -p $PORT` (`apps/web/scripts/run-next.mjs:47-64` also defaults `-H 0.0.0.0` + `PORT -> WEB_PORT -> 3000`) and `apps/daemon/src/index.ts` directly via `process.execPath`, forward `SIGINT`/`SIGTERM`, and shut down the companion process if either exits. Verified live on port `3061` returning `GET /api/health` HTTP `200`. | Fixed (Part 6) |
| R2 | PASS | `package.json:31` (`"start:mcp": "npm run start --workspace=apps/mcp-server"`), `apps/mcp-server/src/index.ts:370-395`, and `apps/mcp-server/src/tools.ts:45-135,585-620`: standalone MCP binds `0.0.0.0:$PORT`, fetches `GET {WEB_BASE_URL}/api/runs` (with 5s timeout and typed `UNAVAILABLE` on failure, never touching disk `RunStore`) when `WEB_BASE_URL` is set, and falls back to `RunStore` only when `WEB_BASE_URL` is unset. `WEB_BASE_URL` documented in `.env.production.example`, `docs/ENV.md`, and `README.md`. Verified with stubbed `fetch` in `apps/mcp-server/test/part6bMcp.test.ts`. | Fixed (Part 6 / 6b) |
| R3 | PASS | `packages/core/src/storage/runStore.ts:62-72` (`resolveDataDir`) defaults locally to `<repo>/data/runtime`, honors mounted `DATA_DIR` paths (e.g. `/data`), and `ensureDir()` (`scripts/start-all.ts:52-53`, `healthCheck.ts:60-61`) creates missing directories recursively. Verified in `packages/core/test/part6Health.test.ts` (`R3`). | Fixed (Part 6) |
| R4 | PASS | `.env.production.example:1-49` contains only empty `KEY=` placeholders (`DEMO_TOKEN=`, `WEB_BASE_URL=`); `package.json:11-14` pins `"node": ">=20"`, `"npm": ">=10.0.0"` while keeping `.nvmrc:1` (`24.14.1`). Verified in `apps/web/test/part6HealthWeb.test.ts` (`R4`) and `npm run check:secrets`. | Fixed (Part 6 / 6b) |
| R5 | PASS | `apps/daemon/src/telegramBot.ts:427-720` guards `TELEGRAM_POLLING_ENABLED` with exclusive `telegram-poller.lock` + HTTP `409` fail-fast; `README.md:265` and `.env.production.example:44-48` mandate `TELEGRAM_POLLING_ENABLED=true` on only one service (`start:all`) and separate dev/prod bot tokens. | Fixed (Part 6) |
| F3 | PASS | `README.md:226-280` (`## Deploy on Railway`) documents two services from one repo (`start:all` with `/data` volume + `start:mcp` with `WEB_BASE_URL` & `?lite=1` healthcheck), exact Railway env var list standardized on `DEMO_TOKEN` (`.env.production.example`, `docs/ENV.md`), public domain generation, and token rotation; `apps/web/src/lib/operatorAuth.ts:38-160` accepts both `DEMO_TOKEN` and `DEMO_ACTION_TOKEN` (verified in `apps/web/test/part6HealthWeb.test.ts`). | Fixed (Part 6 / 6b) |
| G1 | PASS | `scripts/setup-devnet.ts:36-360` persists all Devnet keypairs (`humanSigner1`, `humanSigner2`, `agentProposer`, `settlementWallet`, `multisigCreateKey`) in `keys/`, retries Devnet airdrops with backoff (`tryAirdropWithRetry`), idempotently verifies/reuses existing Squads v4 Multisig & Vault 0 (creating 2-of-3 with `Initiate`-only mask=1 agent only when missing), reuses Devnet SPL mints and tops up only shortfall balances, writes `.env` atomically without printing secrets, and syncs `policy.config.json`. Verified live against Devnet `7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE` (`exit 0`). | Fixed (Part 5) |
| G2 | PASS | `package.json:21` (`"doctor": "tsx scripts/doctor.ts"`) and `scripts/doctor.ts:36-410` verify Node `>=20.0.0`, required/optional env vars, `keys/*.keypair.json` + env secret key parsing, writable `DATA_DIR`, `PORT` precedence, live Solana Mainnet/Devnet RPC slots + Squads Multisig reachability, and live CoinGecko SDK reachability/auth (`client.key.get` / `simple.price.get`) with PASS/INFO/WARN/FAIL status and zero printed secrets. Verified exit `0` both with full `.env` and in isolated 1-key mode. | Fixed (Part 5) |
| H1 | PASS | `apps/web/src/lib/consoleSummary.ts:12-94` (`buildConsolePlainEnglishSummary`), `apps/web/src/components/ConsoleSummaryBanner.tsx:13-55`, and `apps/web/src/app/console/page.tsx:803-809` render a top-of-`/console` one-sentence plain-English summary banner (paper vs realizable USD, broken rules count, and agent proposal state); `apps/web/src/components/TermTooltip.tsx:5-67` (`H1_TOOLTIP_TERMS`) renders interactive `?` tooltips across `TreasuryStatusHeader.tsx`, `RunwayRealityCard.tsx`, `PolicyRulesPanel.tsx`, and `AgentTraceConsole.tsx` for all 10 required terms (`BREACH`, `Realizable`, `Haircut`, `Stablecoin Runway`, `EXIT_RISK`, `Price Divergence`, `Tranche`, `Initiate-only`, `Receipt`, `Devnet feed mapping`); all 4 `<table` elements (`RunwayRealityCard.tsx` holdings, `PolicyRulesPanel.tsx` policy rules & tranche plan, `ProposalsList.tsx` proposals) are wrapped in collapsed-by-default `<details>` elements (no `open` attribute); `apps/web/src/app/globals.css:1-171` and UI components contain zero neon or gradients. Verified in `apps/web/test/part7Ui.test.ts` and `npm run build --workspace=apps/web`. | Fixed (Part 7) |

---

## Part 6b Verification Gate Results (Railway Hardening)

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Zero secret leaks across tracked files, docs, `.env.production.example`, and `.next/static`.
2. **`npx tsc --noEmit` & `npm run typecheck --workspaces --if-present`** — **PASS (exit 0)**
   - Clean across root, `@vaultguard/core`, `@vaultguard/daemon`, `@vaultguard/mcp-server`, and `@vaultguard/web`.
3. **`npm test`** — **PASS (exit 0)**
   - `67` tests passed across `15` test files: `@vaultguard/core` (7 files, 38 tests including 45s `/api/health` cache & `?lite=1` helper), `@vaultguard/daemon` (1 file, 3 tests), `@vaultguard/mcp-server` (2 files, 6 tests including `WEB_BASE_URL` stubbed-fetch & fallback tests), `@vaultguard/web` (5 files, 20 tests including `?lite=1`, `DEMO_TOKEN` + `DEMO_ACTION_TOKEN`, and `>=20` engines check).
4. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
5. **`npm run smoke:mcp`** — **PASS (exit 0)**
6. **`npm run verify:clean`** — **PASS (exit 0)** *(run against committed `HEAD`; commit working tree to re-verify committed snapshot)*
7. **Repo-wide legacy Stage 2 benchmark grep outside tests** — **0 matches outside `test/`** (matches only test assertions/comments in `packages/core/test/math.test.ts` and `apps/web/test/part2Web.test.ts`).

---

## Part 7 Verification Gate Results (`E1`, `H1`)

1. **`npx tsc --noEmit` & `npm run typecheck --workspaces --if-present`** — **PASS (exit 0)**
   - Zero TypeScript errors across root and all 4 workspace packages (`@vaultguard/core`, `@vaultguard/daemon`, `@vaultguard/mcp-server`, `@vaultguard/web`).
2. **`npm test`** — **PASS (exit 0)**
   - `63` tests passed across `14` test files (`@vaultguard/core` 7 files / 37 tests; `@vaultguard/daemon` 1 file / 3 tests; `@vaultguard/mcp-server` 1 file / 4 tests; `@vaultguard/web` 5 files / 19 tests including `part7Ui.test.ts` 3 tests).
3. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
   - Production Next.js build + ESLint + TypeScript validation succeeded across `/` and `/console`.
4. **`npm run check:secrets`** — **PASS (exit 0)**
   - Zero secret leaks across tracked files, `README.md`, `docs/`, and `.next/static` bundles.

---

## Part 6 Verification Gate Results (Railway Readiness)

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Verified zero leaked secrets across tracked files and `.next/static` chunks, plus empty `.env.production.example` values.
2. **`npx tsc --noEmit` & `npm run typecheck --workspaces --if-present`** — **PASS (exit 0)**
   - Clean across root, `@vaultguard/core`, `@vaultguard/daemon`, `@vaultguard/mcp-server`, and `@vaultguard/web`.
3. **`npm test`** — **PASS (exit 0)**
   - `60` tests passed across `13` test files (`@vaultguard/core` 7 files / 37 tests including `part6Health.test.ts`; `@vaultguard/daemon` 1 file / 3 tests; `@vaultguard/mcp-server` 1 file / 4 tests including `/api/health`; `@vaultguard/web` 4 files / 16 tests including `part6HealthWeb.test.ts`).
4. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
   - Production Next.js build succeeded including dynamic route `/api/health`.
5. **Live `npm run start:all` & `npm run start:mcp` `/api/health` checks** — **PASS (exit 0)**
   - `npm run start:all` (`PORT=3061`, `0.0.0.0:3061`) + `curl.exe http://127.0.0.1:3061/api/health`: returned HTTP `200`, `status: 'ok'`, `service: 'vaultguard-web'`, `storeWritable: true`, `coinGeckoReachable: true`, `rpcReachable: true`.
   - `npm run start:mcp` (`PORT=4061`, `0.0.0.0:4061`) + `curl.exe http://127.0.0.1:4061/api/health`: returned HTTP `200`, `status: 'ok'`, `service: 'vaultguard-mcp-server'`, `storeWritable: true`, `coinGeckoReachable: true`, `rpcReachable: true`.

---

## Part 5 Verification Gate Results

1. **`npm run scan:history`** — **PASS (exit 0)**
   - Output: `History scan PASSED: 0 secret findings across full git commit history (engine=git-log-stream).`
2. **`npm run verify:clean`** — **PASS (exit 0)**
   - Cloned committed `HEAD` to isolated temp dir, ran `npm ci` (`542 packages`), `npm run check:secrets` (`0 findings across 108 tracked files`), `npx tsc --noEmit`, `npm test` (`54` tests passed across `@vaultguard/core` 34, `@vaultguard/daemon` 3, `@vaultguard/mcp-server` 4, `@vaultguard/web` 13), and `npm run build --workspace=apps/web`.
3. **`npm run doctor`** — **PASS (exit 0)**
   - Live `.env`: verified Node `v24.14.1`, CoinGecko auth (`client.key.get()`), Mainnet RPC (`slot=479480312`), Devnet RPC + Squads Multisig (`7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE`), and `4/4` keypair files without printing secrets.
   - 1-key isolated check (`COINGECKO_PRO_API_KEY` only): verified `Summary: ok=true | mainnetReady=true | devnetReady=false` (`exit 0`).
4. **`npm run setup:devnet` (idempotent re-run)** — **PASS (exit 0)**
   - Reused `keys/` keypairs, reused existing Devnet Squads v4 Multisig `7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE` (`mask=1`), reused existing Devnet mints, topped up only Volatile shortfall (`+417,227.001`), and wrote `.env` without printing secrets.
5. **`npm run check:secrets` & `npx tsc --noEmit`** — **PASS (exit 0)**

---

## Part 4 Verification Gate Results

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Output: `Secret check PASSED: 0 findings across 128 file(s) (mode=workspace-walk+28 .next/static).`
2. **`npx tsc --noEmit` & `npm run typecheck --workspaces --if-present`** — **PASS (exit 0)**
   - Clean across root `tsconfig.json`, `@vaultguard/core`, `@vaultguard/daemon`, `@vaultguard/mcp-server`, and `@vaultguard/web`.
3. **`npm test`** — **PASS (exit 0)**
   - `@vaultguard/core`: `6` test files, `34` tests passed (`rpcRateLimit.test.ts` 3, `receipts.test.ts` 4, `telegram.test.ts` 4, `math.test.ts` 14, `part2Core.test.ts` 5, `part3Core.test.ts` 4).
   - `@vaultguard/daemon`: `1` test file, `3` tests passed (`part4Daemon.test.ts` 3 covering `C1`, `C2`, `C3`, `C4`).
   - `@vaultguard/mcp-server`: `1` test file, `3` tests passed (`part3Mcp.test.ts` 3).
   - `@vaultguard/web`: `2` test files, `10` tests passed (`part2Web.test.ts` 5, `part3Web.test.ts` 5).

---

## Part 3 Verification Gate Results

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Output: `Secret check PASSED: 0 findings across 124 file(s) (mode=workspace-walk+28 .next/static).`
2. **`npx tsc --noEmit` & `npm run typecheck --workspace=apps/web`** — **PASS (exit 0)**
3. **`npm test`** — **PASS (exit 0)**
   - `@vaultguard/core`: `6` test files, `33` tests passed (`rpcRateLimit.test.ts` 3, `receipts.test.ts` 4, `telegram.test.ts` 3, `math.test.ts` 14, `part2Core.test.ts` 5, `part3Core.test.ts` 4).
   - `@vaultguard/mcp-server`: `1` test file, `3` tests passed (`part3Mcp.test.ts` 3).
   - `@vaultguard/web`: `2` test files, `10` tests passed (`part2Web.test.ts` 5, `part3Web.test.ts` 5).
4. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
   - Built all App Router pages & routes including `/api/admin/reset` and `/api/operator`.
5. **`npm run smoke:mcp`** — **PASS (exit 0)**
   - Output: `GET /health`, `/llms.txt`, 6 MCP tools, `evaluate_treasury_policy` (`receipts=12`), `receipt://chain_f4c247fdeb99`, `simulate_liquidity_tranches` (`tranches=5, maxImpact=1.40%, saved=$2622.08, receipts=5`), `get_agent_activity` (`daemonRuns=5, proposals=5`).
6. **`npm run test:e2e --workspace=packages/core`** — **PASS (exit 0)**
   - Live Solana Devnet E2E passed (`transactionIndex=7`, `memoTag=VG|T1/12|RECEIPT:1dfb79e45ed311ae`, `guardrailError=Unauthorized (6004)`, `executeSignature=3Hrym2Hbd4T5h2BzFLCgy828EDjRrfvxWFhubaep2GsKM66kS5RkiEdDDbHmMZSWQkXkEYVtBGwbQscfN53E424r`).
7. **10 back-to-back `POST /api/evaluate` against live `next start` (`127.0.0.1:3047`)** — **PASS (exit 0)**
   - All 10 requests returned HTTP `200`, `status: 'OK'`, `fiveXxCount=0` (`run=1 cached=False`, `run=2..10 cached=True`); verified `/api/operator` returns `publicActions: 'readonly'` and unauthenticated `POST /api/propose` returns HTTP `403`.

---

## Part 2 Verification Gate Results

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Output: `Secret check PASSED: 0 findings across 111 file(s) (mode=workspace-walk+26 .next/static).`
2. **`npx tsc --noEmit`** — **PASS (exit 0)** (plus `npm run typecheck --workspaces --if-present` passed across all 4 workspaces).
3. **`npm test`** — **PASS (exit 0)**
   - `@vaultguard/core`: `5` test files, `29` tests passed (`rpcRateLimit.test.ts` 3, `receipts.test.ts` 4, `telegram.test.ts` 3, `math.test.ts` 14, `part2Core.test.ts` 5).
   - `@vaultguard/web`: `1` test file, `5` tests passed (`part2Web.test.ts` 5).
4. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
5. **10 back-to-back `POST /api/evaluate` against live `next start` (`127.0.0.1:3098`)** — **PASS**
   - All 10 requests returned HTTP `200`, `status: 'OK'`, `receipts: 12`, zero 5xx (`i=1` uncached `5000ms`, `i=2..10` cached `4..8ms`).
6. **Deliberately bad `SOLANA_RPC_URL` (`127.0.0.1:59999` cold + local toggleable relay `127.0.0.1:4199` primed-then-503)** — **PASS**
   - Cold bad RPC: `POST /api/evaluate` and `GET /api/proposals` returned HTTP `503`, `Retry-After: 10`, `status: 'UNAVAILABLE'`, `retryAfterMs: 10000`, `stale: false`.
   - Primed-then-failing RPC: `POST /api/evaluate` and `GET /api/proposals` returned HTTP `503`, `status: 'UNAVAILABLE'`, `stale: true`, `retryAfterMs: 10000`, `lastGoodAtUtc` populated with last-good `result` (`paperTotal=448963.0459353763`) and `proposalsCount=6`; `RunwayRealityCard` rendered `UNAVAILABLE — Showing Stale Last-Good Snapshot` without crashing (verified in `part2Web.test.ts` + live payload render check).

---

## Part 1 Baseline Command Verification Results (Prior State)

1. **`npm run check:secrets`** — **PASS (exit 0)**
   - Output: `Secret check PASSED: 0 findings across 105 file(s) (mode=workspace-walk+26 .next/static).` (Note: fell back to `workspace-walk` because `.git` does not exist.)
2. **`npx tsc --noEmit`** — **PASS (exit 0)**
   - Output: No diagnostics across root `tsconfig.json`.
   - Also ran `npm run typecheck --workspaces --if-present`: **PASS (exit 0)** across `@vaultguard/core`, `@vaultguard/daemon`, `@vaultguard/mcp-server`, `@vaultguard/web`.
3. **`npm test`** — **PASS (exit 0)**
   - Output: `@vaultguard/core`: `4` test files passed (`20` tests passed: `rpcRateLimit.test.ts` 3, `receipts.test.ts` 4, `telegram.test.ts` 3, `math.test.ts` 10). Note: `apps/daemon`, `apps/mcp-server`, and `apps/web` define no `test` script.
4. **`npm run build --workspace=apps/web`** — **PASS (exit 0)**
   - Output: Next.js `15.5.29` compiled, linted, typechecked, and built routes (`/`, `/_not-found`, `/console`, and `/api/{evaluate,notify/test,proposals,propose,runs,signers/execute,test-guardrail}`).
5. **`npm run smoke:mcp`** — **PASS (exit 0)**
   - Output: Verified `GET /health`, `GET /llms.txt`, 6 MCP tools listed, `evaluate_treasury_policy` (`receipts=9`), `receipt://rcpt_8b6bc2ffc732`, `simulate_liquidity_tranches` (`tranches=5, maxImpact=1.43%, saved=$2661.07, receipts=5`), `get_agent_activity` (`daemonRuns=5, proposals=5`).
6. **`npm run test:e2e --workspace=packages/core`** — **PASS (exit 0)**
   - Note: Root `package.json` does not define a root `test:e2e` script; executed via `packages/core` workspace (`vitest run --config vitest.e2e.config.ts`).
   - Output: `1` test file passed (`1` test passed in `25455ms`): `multisigPda=7T4ez5ZeAbZD1W3P2MVnDEM3JQVmMFFCavVwsQ86SNyE`, `transactionIndex=6`, `memoTag=VG|T1/12|RECEIPT:fc6e8b9f31a3e0d7`, `guardrailError=Unauthorized (6004)`, `executeSignature=YYnfsiuu4qocJrCMYSEcBMqRrqhCLF9Gqw4WyhmEvGnN5Ud6WLPWYJ4aCDVJ1mMfUYoDdGhSiDqE4D8nPpNQSvy`, `movedBaseUnits=78469763968`.

## Stage 2 Math Benchmark Recomputation (`A10`)

Executed via `packages/core/src/index.ts` (`valuatePortfolio`, `evaluatePolicy`, `buildTranchePlanSummary`) against Section 3.2 synthetic vector (`USDC`: 200,000 @ `$1.00`; `SOL`: 2,500 @ `$160.00`, `L=$45M`, `Vol24h=$120M`; `TOKEN-X`: 2,000,000 @ `$0.20`, `L=$1.2M`, `Vol24h=$280k`; `B=$50,000/mo`):

- `paperTotalUsd`: `$1,000,000.00`
- `realizableTotalUsd`: `$833,013.1004366812` (`$833,013.10`)
- `liquidityHaircutUsd`: `$166,986.89956331882` (`$166,986.90`)
- `TOKEN-X` 6-tranche (`5 × $9,000 + 1 × $5,000`) results:
  - `naiveSlippageUsd`: `$3,846.153846153846` (`$3,846.15`)
  - `maxSafeTrancheUsd`: `$9,137.055837563452` (`chunkSizeUsd = $9,000`)
  - `tranchedSlippageUsd`: `$706.3469445914586` (`$706.35`)
  - **Computed `slippageSavedUsd`**: **`$3,139.806901562388` (`$3,139.81`)** vs. legacy static Stage 2 landing-page constant (difference: `-$0.73`), replaced with deterministic engine calculation.
