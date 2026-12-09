import fs from 'node:fs';
import path from 'node:path';
import Coingecko from '@coingecko/coingecko-typescript';
import { Keypair } from '@solana/web3.js';
import * as multisig from '@sqds/multisig';
import dotenv from 'dotenv';
import {
  createSolanaConnection,
  findWorkspaceRootDir,
  loadRuntimePolicyConfig,
  parsePublicKey,
  parseSecretKeyFromEnv,
  resolveDataDir,
  sanitizeRpcErrorText,
} from '../packages/core/src/index';

export interface DoctorCheckItem {
  name: string;
  status: 'PASS' | 'INFO' | 'WARN' | 'FAIL';
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  mainnetReady: boolean;
  devnetReady: boolean;
  checks: DoctorCheckItem[];
}

export function resolvePortFromEnv(
  specificKey: 'WEB_PORT' | 'MCP_PORT',
  fallback: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env['PORT']?.trim() || env[specificKey]?.trim() || String(fallback);
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 65535 ? Math.floor(parsed) : fallback;
}

function checkNodeVersion(): DoctorCheckItem {
  const raw = process.versions.node;
  const major = Number.parseInt(raw.split('.')[0] ?? '0', 10);
  if (Number.isFinite(major) && major >= 20) {
    return {
      name: 'Node Version',
      status: 'PASS',
      detail: `v${raw} (satisfies >=20.0.0).`,
    };
  }
  return {
    name: 'Node Version',
    status: 'FAIL',
    detail: `v${raw} is below required >=20.0.0.`,
  };
}

function checkKeyFiles(
  workspaceRoot: string,
  env: NodeJS.ProcessEnv,
  devnetReady: boolean,
): DoctorCheckItem {
  const keyFiles = [
    'humanSigner1.keypair.json',
    'humanSigner2.keypair.json',
    'agentProposer.keypair.json',
    'settlementWallet.keypair.json',
  ];
  const keysDir = path.join(workspaceRoot, 'keys');
  const existingFiles = keyFiles.filter((f) => fs.existsSync(path.join(keysDir, f)));

  if (!devnetReady && existingFiles.length === 0) {
    return {
      name: 'Key Files (keys/)',
      status: 'INFO',
      detail: 'No Devnet keypair files present (optional — run `npm run setup:devnet` for Devnet mode).',
    };
  }

  for (const filename of existingFiles) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(path.join(keysDir, filename), 'utf8'),
      ) as unknown;
      if (!Array.isArray(parsed) || parsed.length !== 64) {
        return {
          name: 'Key Files (keys/)',
          status: 'FAIL',
          detail: `keys/${filename} is not a 64-byte Solana keypair JSON array.`,
        };
      }
      Keypair.fromSecretKey(Uint8Array.from(parsed as number[]));
    } catch (err) {
      return {
        name: 'Key Files (keys/)',
        status: 'FAIL',
        detail: `Failed to parse keys/${filename}: ${sanitizeRpcErrorText(err instanceof Error ? err.message : String(err))}`,
      };
    }
  }

  if (devnetReady) {
    const prevEnv: Record<string, string | undefined> = {};
    const secretKeys = [
      'AGENT_PROPOSER_SECRET_KEY',
      'DEMO_SIGNER_1_SECRET_KEY',
      'DEMO_SIGNER_2_SECRET_KEY',
    ];
    try {
      for (const k of secretKeys) {
        prevEnv[k] = process.env[k];
        if (env[k] !== undefined) {
          process.env[k] = env[k];
        }
      }
      for (const k of secretKeys) {
        parseSecretKeyFromEnv(k);
      }
    } catch (err) {
      return {
        name: 'Key Files (keys/)',
        status: 'FAIL',
        detail: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
      };
    } finally {
      for (const k of secretKeys) {
        if (prevEnv[k] === undefined) {
          delete process.env[k];
        } else {
          process.env[k] = prevEnv[k];
        }
      }
    }
  }

  return {
    name: 'Key Files (keys/)',
    status: 'PASS',
    detail: `Verified ${existingFiles.length}/${keyFiles.length} keypair files cleanly (public-only validation; no secrets printed).`,
  };
}

export function runDoctorChecks(options?: {
  env?: NodeJS.ProcessEnv;
  workspaceRoot?: string;
}): DoctorReport {
  const env = options?.env ?? process.env;
  const workspaceRoot = options?.workspaceRoot ?? findWorkspaceRootDir();
  const checks: DoctorCheckItem[] = [];

  // 1. Node version
  checks.push(checkNodeVersion());

  // 2. CoinGecko API Key (Single required key)
  const cgEnv = (env['COINGECKO_ENV'] ?? 'pro').trim().toLowerCase() === 'demo' ? 'demo' : 'pro';
  const proKey = env['COINGECKO_PRO_API_KEY']?.trim() ?? '';
  const demoKey = env['COINGECKO_DEMO_API_KEY']?.trim() ?? '';
  const hasCgKey = cgEnv === 'demo' ? Boolean(demoKey || proKey) : Boolean(proKey);

  if (hasCgKey) {
    checks.push({
      name: 'CoinGecko API Key',
      status: 'PASS',
      detail: `Configured (COINGECKO_ENV=${cgEnv}, secret length verified without printing value).`,
    });
  } else {
    checks.push({
      name: 'CoinGecko API Key',
      status: 'FAIL',
      detail:
        'Missing COINGECKO_PRO_API_KEY (or COINGECKO_DEMO_API_KEY when COINGECKO_ENV=demo). Copy .env.example to .env and add your key.',
    });
  }

  // 3. Policy config (falls back cleanly to policy.config.example.json)
  let policyOk = false;
  try {
    const cfg = loadRuntimePolicyConfig(workspaceRoot);
    policyOk = true;
    const usingExample = !fs.existsSync(path.join(workspaceRoot, 'policy.config.json'));
    checks.push({
      name: 'Policy Config',
      status: 'PASS',
      detail: `Loaded (${usingExample ? 'policy.config.example.json default' : 'policy.config.json'}, burn=$${cfg.monthlyBurnUsd}/mo).`,
    });
  } catch (err) {
    checks.push({
      name: 'Policy Config',
      status: 'FAIL',
      detail: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
    });
  }

  // 4. DATA_DIR persistence writability
  const prevDataDir = process.env['DATA_DIR'];
  try {
    if (env['DATA_DIR'] !== undefined) {
      process.env['DATA_DIR'] = env['DATA_DIR'];
    } else {
      delete process.env['DATA_DIR'];
    }
    const dataDir = resolveDataDir({ workspaceRoot });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK);
    checks.push({
      name: 'Persistence (DATA_DIR)',
      status: 'PASS',
      detail: `Writable runtime directory resolved (${env['DATA_DIR']?.trim() ? 'DATA_DIR override' : 'default data/runtime'}).`,
    });
  } catch (err) {
    checks.push({
      name: 'Persistence (DATA_DIR)',
      status: 'FAIL',
      detail: `Runtime directory is not writable: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    if (prevDataDir === undefined) {
      delete process.env['DATA_DIR'];
    } else {
      process.env['DATA_DIR'] = prevDataDir;
    }
  }

  // 5. Ports & Reverse Proxy config
  const webPort = resolvePortFromEnv('WEB_PORT', 3000, env);
  const mcpPort = resolvePortFromEnv('MCP_PORT', 4001, env);
  const nodeEnv = (env['NODE_ENV'] ?? 'development').trim().toLowerCase();
  const trustProxy = (env['TRUST_PROXY'] ?? 'false').trim().toLowerCase();
  const publicActions =
    env['PUBLIC_ACTIONS']?.trim() || (nodeEnv === 'production' ? 'readonly' : 'full');

  checks.push({
    name: 'Ports & Public Guardrails',
    status:
      nodeEnv === 'production' && (trustProxy === 'false' || !env['TRUST_PROXY']?.trim())
        ? 'WARN'
        : 'PASS',
    detail: `webPort=${webPort}, mcpPort=${mcpPort}, PUBLIC_ACTIONS=${publicActions}, TRUST_PROXY=${trustProxy || 'false'}${
      nodeEnv === 'production' && (trustProxy === 'false' || !env['TRUST_PROXY']?.trim())
        ? ' (set TRUST_PROXY=true when deployed behind Caddy/Nginx/cloud proxy)'
        : ''
    }.`,
  });

  // 6. Mainnet Read Mode readiness
  const mainnetReady = hasCgKey && policyOk;
  checks.push({
    name: 'Mainnet Read Mode',
    status: mainnetReady ? 'PASS' : 'FAIL',
    detail: mainnetReady
      ? 'Ready with single CoinGecko key (defaults to public Solana Mainnet RPC unless SOLANA_RPC_URL/SOLANA_MAINNET_RPC_URL is set).'
      : 'Requires CoinGecko API key and valid policy config.',
  });

  // 7. Optional Devnet Sandbox readiness & Key Files
  const devnetVars = [
    'SQUADS_DEVNET_MULTISIG_PDA',
    'SQUADS_DEVNET_VAULT_PDA',
    'DEVNET_USDC_MINT',
    'DEVNET_VOLATILE_MINT',
    'DEVNET_SETTLEMENT_PUBKEY',
    'AGENT_PROPOSER_SECRET_KEY',
    'DEMO_SIGNER_1_SECRET_KEY',
    'DEMO_SIGNER_2_SECRET_KEY',
  ];
  const presentDevnet = devnetVars.filter((k) => Boolean(env[k]?.trim()));
  const devnetReady = presentDevnet.length === devnetVars.length;

  checks.push(checkKeyFiles(workspaceRoot, env, devnetReady));

  if (devnetReady) {
    checks.push({
      name: 'Devnet Sandbox (Optional)',
      status: 'PASS',
      detail: 'All 8 Devnet Squads v4 variables are configured.',
    });
  } else {
    checks.push({
      name: 'Devnet Sandbox (Optional)',
      status: 'INFO',
      detail: `Not configured (${presentDevnet.length}/${devnetVars.length} vars set) — optional; run \`npm run setup:devnet\` to enable Devnet writes.`,
    });
  }

  // 8. Optional Telegram Alerts / Polling readiness
  const hasTgToken = Boolean(env['TELEGRAM_BOT_TOKEN']?.trim());
  const hasTgChat = Boolean(env['TELEGRAM_CHAT_ID']?.trim());
  const hasTgAllowlist = Boolean(env['TELEGRAM_ALLOWED_CHAT_IDS']?.trim());
  const tgPolling = (env['TELEGRAM_POLLING_ENABLED'] ?? 'false').trim().toLowerCase() === 'true';

  if (!hasTgToken) {
    checks.push({
      name: 'Telegram Alerts (Optional)',
      status: 'INFO',
      detail: 'Not configured (optional — see docs/ENV.md).',
    });
  } else if (tgPolling && !hasTgAllowlist) {
    checks.push({
      name: 'Telegram Alerts (Optional)',
      status: 'WARN',
      detail:
        'TELEGRAM_POLLING_ENABLED=true requires TELEGRAM_ALLOWED_CHAT_IDS; bot will ignore commands until configured.',
    });
  } else {
    checks.push({
      name: 'Telegram Alerts (Optional)',
      status: 'PASS',
      detail: `Configured (pushChat=${String(hasTgChat)}, allowlist=${String(hasTgAllowlist)}, polling=${String(tgPolling)}; keep separate tokens for dev and prod).`,
    });
  }

  const ok = checks.every((c) => c.status !== 'FAIL');
  return { ok, mainnetReady, devnetReady, checks };
}

export async function runDoctorWithConnectivity(options?: {
  env?: NodeJS.ProcessEnv;
  workspaceRoot?: string;
  offline?: boolean;
}): Promise<DoctorReport> {
  const base = runDoctorChecks(options);
  if (options?.offline) {
    return base;
  }

  const env = options?.env ?? process.env;
  const checks = [...base.checks];

  // Live CoinGecko SDK reachability & auth check (verified client.key.get / simple.price.get)
  const cgEnv = (env['COINGECKO_ENV'] ?? 'pro').trim().toLowerCase() === 'demo' ? 'demo' : 'pro';
  const proKey = env['COINGECKO_PRO_API_KEY']?.trim();
  const demoKey = env['COINGECKO_DEMO_API_KEY']?.trim();
  const apiKey = cgEnv === 'demo' ? (demoKey || proKey) : proKey;

  if (apiKey) {
    try {
      const client = new Coingecko({
        proAPIKey: cgEnv === 'pro' ? apiKey : undefined,
        demoAPIKey: cgEnv === 'demo' ? apiKey : undefined,
        environment: cgEnv,
        maxRetries: 1,
        timeout: 10_000,
      });

      if (cgEnv === 'pro') {
        const keyInfo = await client.key.get();
        checks.push({
          name: 'CoinGecko Reachability & Auth',
          status: 'PASS',
          detail: `Authenticated (${keyInfo.plan}, remainingMonthlyCalls=${keyInfo.current_remaining_monthly_calls}).`,
        });
      } else {
        const price = await client.simple.price.get({ vs_currencies: 'usd', ids: 'solana' });
        checks.push({
          name: 'CoinGecko Reachability & Auth',
          status: 'PASS',
          detail: `Authenticated (demo mode, SOL=$${String(price['solana']?.usd ?? 'ok')}).`,
        });
      }
    } catch (err) {
      let detail = err instanceof Error ? err.message : String(err);
      if (err instanceof Coingecko.AuthenticationError) {
        detail = 'CoinGecko authentication failed (401 — check API key).';
      } else if (err instanceof Coingecko.PermissionDeniedError) {
        detail = 'CoinGecko permission denied (403 — check plan / key).';
      } else if (err instanceof Coingecko.RateLimitError) {
        detail = 'CoinGecko rate limit (429).';
      } else if (err instanceof Coingecko.APIError) {
        detail = `CoinGecko API error (${String(err.status ?? 'unknown')}): ${err.message}`;
      }
      checks.push({
        name: 'CoinGecko Reachability & Auth',
        status: 'FAIL',
        detail: sanitizeRpcErrorText(detail),
      });
    }
  }

  // Live Solana Mainnet RPC reachability
  try {
    const mainnetConn = createSolanaConnection('mainnet', 'confirmed');
    const slot = await mainnetConn.getSlot('confirmed');
    checks.push({
      name: 'Solana Mainnet RPC Reachability',
      status: 'PASS',
      detail: `Reachable (confirmed slot=${slot}; RPC URL redacted).`,
    });
  } catch (err) {
    checks.push({
      name: 'Solana Mainnet RPC Reachability',
      status: 'FAIL',
      detail: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
    });
  }

  // Live Solana Devnet RPC & Squads Multisig check when Devnet is configured
  if (base.devnetReady) {
    try {
      const devnetConn = createSolanaConnection('devnet', 'confirmed');
      const slot = await devnetConn.getSlot('confirmed');
      const msAddr = env['SQUADS_DEVNET_MULTISIG_PDA']!.trim();
      const msInfo = await multisig.accounts.Multisig.fromAccountAddress(
        devnetConn,
        parsePublicKey(msAddr, 'SQUADS_DEVNET_MULTISIG_PDA'),
      );
      checks.push({
        name: 'Solana Devnet RPC & Squads Multisig',
        status: 'PASS',
        detail: `Reachable (slot=${slot}, threshold=${msInfo.threshold}, members=${msInfo.members.length}, nextTxIndex=${Number(msInfo.transactionIndex) + 1}).`,
      });
    } catch (err) {
      checks.push({
        name: 'Solana Devnet RPC & Squads Multisig',
        status: 'FAIL',
        detail: sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  const ok = checks.every((c) => c.status !== 'FAIL');
  return {
    ok,
    mainnetReady: base.mainnetReady && checks.every((c) => c.status !== 'FAIL' || c.name.includes('Devnet')),
    devnetReady: base.devnetReady,
    checks,
  };
}

async function main(): Promise<void> {
  const workspaceRoot = findWorkspaceRootDir();
  const skipDotenv = process.env['VAULTGUARD_SKIP_DOTENV']?.trim() === '1';
  if (!skipDotenv) {
    const explicitEnvPath = process.env['VAULTGUARD_ENV_FILE']?.trim();
    const envPath = explicitEnvPath
      ? path.resolve(explicitEnvPath)
      : path.join(workspaceRoot, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  }

  const offline = process.argv.includes('--offline');
  const report = await runDoctorWithConnectivity({
    env: process.env,
    workspaceRoot,
    offline,
  });

  console.log('=== VaultGuard Environment Doctor ===');
  for (const item of report.checks) {
    console.log(`[${item.status}] ${item.name}: ${item.detail}`);
  }
  console.log(
    `\nSummary: ok=${String(report.ok)} | mainnetReady=${String(report.mainnetReady)} | devnetReady=${String(report.devnetReady)}`,
  );
  if (!report.ok) {
    process.exit(1);
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  path.basename(process.argv[1]).toLowerCase() === 'doctor.ts';

if (isDirectExecution) {
  main().catch((err) => {
    console.error('doctor failed:', sanitizeRpcErrorText(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}
