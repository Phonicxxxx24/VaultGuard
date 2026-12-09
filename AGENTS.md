# AGENTS.md — VaultGuard Autonomous Build Rules (Google Antigravity / Gemini 4 Hydrogen)

This file defines mandatory engineering, SDK, and execution rules for all coding agents working in this repository. Read this file and `SPEC.md` completely before editing or creating any file.

---

## 1. Strict Phase-Gate Execution Protocol (MANDATORY)

1. **Execute ONLY the single phase requested by the user.** Never start the next phase automatically.
2. **No stubs, no placeholders, no skipped files.** Every file listed in the active phase of `SPEC.md` must be completely implemented and type-safe.
3. **Verify before advancing:** At the end of the active phase, run every command listed in that phase's **Verification Gate**. If any command fails, diagnose and fix the error until every command exits with code `0`.
4. **Stop and report cleanly:** Once all gate commands pass, output a concise summary of:
   - Files created or modified
   - Exact verification commands run and their results
   - Any manual step needed before the next phase (e.g., pasting `COINGECKO_PRO_API_KEY` into `.env`)
   Then **STOP** and wait for the user to trigger the next phase.

---

## 2. Anti-Hallucination & Grounding Rules

1. **Zero LLM Math:** All financial math (valuation, AMM price impact, realizable runway, concentration excess, tranche sizing, slippage savings) MUST live in deterministic TypeScript under `packages/core/src/math/`. Never delegate arithmetic to an LLM.
2. **Zero Fabricated Market Data:** Never invent fallback prices, pool reserves, or token metrics. Every market figure must come from live `@coingecko/coingecko-typescript` responses wrapped in a `DataReceipt` with SHA-256 hash, endpoint name, params, and UTC timestamp. If a live fetch fails, return an explicit `UNAVAILABLE` state.
3. **Never Guess External SDK Methods:**
   - Before writing CoinGecko API code (Phase 3), query the connected **`coingecko-docs` MCP server** to verify exact `@coingecko/coingecko-typescript` method names and parameter types.
   - Before writing Squads v4 code (Phase 4), verify `@sqds/multisig` signatures against Section 5.3 of `SPEC.md` and installed `.d.ts` definitions inside `node_modules/@sqds/multisig`.
4. **Track Boundary Discipline (AI Agents Track):**
   - This is an **AI Agents** submission — NOT an Analytics dashboard, NOT a speculative trading bot, and NOT a retail portfolio chatbot.
   - Keep the UI focused as an **Agent Operations Console** (Policy Rules, Autonomous Trace, Onchain Squads Proposals, Guardrail Proof, Data Receipts).
5. **UI Aesthetic Rules:**
   - Use crisp, solid, high-contrast operational surfaces (clean light or matte dark glass/solid panels).
   - **NEVER** use neon glows, glowing borders, or cyberpunk color gradients.
   - Include visible CoinGecko attribution linking to `https://www.coingecko.com/en/api` wherever CoinGecko data is displayed.

---

## 3. Secret & Key Hygiene (Disqualification Prevention)

1. `.env`, `.env.local`, `.env.*.local`, `keys/`, and `*.keypair.json` MUST be ignored in `.gitignore` before any keypair or secret is generated.
2. NEVER hardcode API keys or secret keys in source files, tests, or configs.
3. `COINGECKO_PRO_API_KEY`, `AGENT_PROPOSER_SECRET_KEY`, `DEMO_SIGNER_1_SECRET_KEY`, and `DEMO_SIGNER_2_SECRET_KEY` are **server-side only**. NEVER prefix them with `NEXT_PUBLIC_` and NEVER import them into client components.
4. Commit `.env.example` with empty placeholder values only.

---

## 4. CoinGecko TypeScript SDK — Mandatory Prompt Rules

### Install
```bash
npm install @coingecko/coingecko-typescript
```

### Client Setup
```typescript
import Coingecko from '@coingecko/coingecko-typescript';

const client = new Coingecko({
  proAPIKey: process.env['COINGECKO_PRO_API_KEY'],
  environment: 'pro', // or 'demo' with demoAPIKey
  maxRetries: 2,
});
```

- Load API keys from environment variables. Never hardcode.
- Initialize one reusable client instance.
- Run Vitest with `environment: 'node'` (`jsdom` is NOT supported by `@coingecko/coingecko-typescript`).

### Finding Methods (NEVER GUESS)
Methods map to endpoint paths using camelCase, but names are **not always predictable** — path parameters like `{address}` may become part of the method name (e.g., `getAddress()`, `getAddresses()`, `getNetwork()`, `getID()`).

**Before using any SDK method, you MUST verify the exact method name:**
1. Query the connected `coingecko-docs` MCP server or inspect `https://docs.coingecko.com/reference/{operationId}.md` (check the `#### SDK Examples` TypeScript snippet).
2. Check the full method list if needed: `https://docs.coingecko.com/docs/sdk-typescript-methods.md`.

### Error Handling
Catch specific SDK exceptions — never use bare `catch (e)` without narrowing the error type:
```typescript
import Coingecko from '@coingecko/coingecko-typescript';

try {
  const response = await client.simple.price.get({ vs_currencies: 'usd', ids: 'bitcoin' });
} catch (err) {
  if (err instanceof Coingecko.RateLimitError) {
    // Back off — 429 received
  } else if (err instanceof Coingecko.NotFoundError) {
    // Invalid coin ID or endpoint
  } else if (err instanceof Coingecko.APIError) {
    console.error(err.status, err.headers);
  } else {
    throw err;
  }
}
```

### Hard Rules
- **ALWAYS** use `@coingecko/coingecko-typescript`. **NEVER** use raw `fetch`, `axios`, or `node-fetch` for CoinGecko endpoints.
- Rely on the SDK's built-in retry (`maxRetries`). Never write manual retry loops.
- Use SDK types for params and responses (e.g., `Coingecko.Simple.PriceGetParams`).
- Use the second argument for per-request overrides: `client.simple.price.get(params, { maxRetries: 5 })`.

---

## 5. Squads v4 SDK (`@sqds/multisig`) — Critical Type Rules

- Program ID on both Solana Devnet and Mainnet: `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`.
- Always fund **Vault 0 PDA** (`multisig.getVaultPda({ multisigPda, index: 0 })[0]`), NEVER the `multisigPda` itself.
- Creating a runnable proposal requires **TWO sequential RPC calls**:
  1. `multisig.rpc.vaultTransactionCreate(...)` — takes `creator: PublicKey` and `feePayer: Keypair`.
  2. `multisig.rpc.proposalCreate(...)` — takes `creator: Keypair` and `feePayer: Keypair`.
- Approving and executing:
  - `multisig.rpc.proposalApprove(...)` — takes `member: Keypair` and `feePayer: Keypair`.
  - `multisig.rpc.vaultTransactionExecute(...)` — takes `member: PublicKey`, `signers: [Keypair]`, and `feePayer: Keypair`.
- Always compute `transactionIndex` dynamically from onchain state:
  `const info = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);`
  `const nextIndex = BigInt(Number(info.transactionIndex) + 1);`
- For Devnet UI inspection, reference **`https://backup.app.squads.so`** (with Custom RPC `https://api.devnet.solana.com`), NEVER `devnet.squads.so` (which is v3 only).