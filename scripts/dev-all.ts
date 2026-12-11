import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import dotenv from 'dotenv';
import { findWorkspaceRootDir } from '../packages/core/src/index';

const require = createRequire(import.meta.url);

interface ManagedChild {
  label: string;
  child: ChildProcess;
}

function resolvePort(raw: string | undefined, fallback: number): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return String(fallback);
  }
  const parsed = Number(trimmed);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) {
    return String(Math.floor(parsed));
  }
  return String(fallback);
}

function terminateChild(child: ChildProcess | null, label: string): void {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Ignore if already exited
  }

  setTimeout(() => {
    if (child.exitCode === null && !child.killed) {
      console.warn(`[dev] Force-stopping ${label} (pid=${String(child.pid)}) after shutdown timeout.`);
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
  }, 2_500).unref();
}

function main(): void {
  const rootDir = findWorkspaceRootDir();
  if (process.env['VAULTGUARD_SKIP_DOTENV']?.trim() !== '1') {
    const customEnv = process.env['VAULTGUARD_ENV_FILE']?.trim();
    const envPath = customEnv ? path.resolve(customEnv) : path.join(rootDir, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  }

  const withDaemon =
    process.argv.includes('--with-daemon') ||
    process.env['DEV_INCLUDE_DAEMON']?.trim() === '1';

  const hasCoinGeckoKey = Boolean(
    process.env['COINGECKO_PRO_API_KEY']?.trim() || process.env['COINGECKO_DEMO_API_KEY']?.trim(),
  );
  const devnetConfigured = Boolean(
    process.env['SQUADS_DEVNET_MULTISIG_PDA']?.trim() &&
      process.env['AGENT_PROPOSER_SECRET_KEY']?.trim(),
  );

  if (!hasCoinGeckoKey) {
    console.warn(
      '[dev] Warning: COINGECKO_PRO_API_KEY is not set in .env yet. Copy .env.example -> .env and add your key for live market evaluation.',
    );
  }

  const webDir = path.join(rootDir, 'apps', 'web');
  const mcpDir = path.join(rootDir, 'apps', 'mcp-server');
  const daemonDir = path.join(rootDir, 'apps', 'daemon');

  const webPort = resolvePort(process.env['WEB_PORT'], 3000);
  const mcpPort = resolvePort(process.env['MCP_PORT'], 4001);

  const tsxPkgPath = require.resolve('tsx/package.json', { paths: [rootDir, mcpDir, daemonDir] });
  const tsxCli = path.join(path.dirname(tsxPkgPath), 'dist', 'cli.mjs');

  console.log('=== VaultGuard Local Dev Environment ===');
  console.log(`Web Overview & Console: http://localhost:${webPort}  (http://localhost:${webPort}/console)`);
  console.log(`MCP Streamable HTTP:    http://localhost:${mcpPort}/mcp  (manifest: http://localhost:${mcpPort}/llms.txt)`);
  console.log(
    `Mode Readiness:         Mainnet Read=${hasCoinGeckoKey ? 'READY' : 'NEEDS COINGECKO KEY'} | Devnet Sandbox=${devnetConfigured ? 'READY' : 'NOT INITIALIZED (run npm run setup:devnet)'}`,
  );

  // Isolate child PORT variables so Web and MCP never bind the same port if PORT was set globally
  const sharedChildEnv: NodeJS.ProcessEnv = { ...process.env };
  delete sharedChildEnv['PORT'];

  const children: ManagedChild[] = [];

  // Clear stale Next.js dev cache just like apps/web predev
  fs.rmSync(path.join(webDir, '.next-dev'), { recursive: true, force: true });

  const webChild = spawn(process.execPath, ['scripts/run-next.mjs', 'dev', '-p', webPort], {
    cwd: webDir,
    env: {
      ...sharedChildEnv,
      WEB_PORT: webPort,
    },
    stdio: 'inherit',
  });
  children.push({ label: 'web', child: webChild });

  const mcpChild = spawn(process.execPath, [tsxCli, 'src/index.ts'], {
    cwd: mcpDir,
    env: {
      ...sharedChildEnv,
      MCP_PORT: mcpPort,
    },
    stdio: 'inherit',
  });
  children.push({ label: 'mcp', child: mcpChild });

  if (withDaemon) {
    if (devnetConfigured) {
      console.log('Autonomous Daemon:      ENABLED (writing runs to data/runtime/runs.jsonl)');
      const daemonChild = spawn(process.execPath, [tsxCli, 'src/index.ts'], {
        cwd: daemonDir,
        env: { ...sharedChildEnv },
        stdio: 'inherit',
      });
      children.push({ label: 'daemon', child: daemonChild });
    } else {
      console.log(
        'Autonomous Daemon:      SKIPPED (Devnet not initialized — run `npm run setup:devnet` first)',
      );
    }
  }

  let shuttingDown = false;
  let exitCodeToUse = 0;
  let remaining = children.length;

  const triggerShutdown = (reason: string, preferredExitCode: number): void => {
    if (!shuttingDown) {
      shuttingDown = true;
      exitCodeToUse = preferredExitCode;
      console.log(`\n[dev] ${reason}`);
      for (const entry of children) {
        terminateChild(entry.child, entry.label);
      }
    }
  };

  for (const entry of children) {
    entry.child.on('exit', (code, signal) => {
      remaining -= 1;
      if (!shuttingDown) {
        const exitCode = code !== null && code !== 0 ? code : 1;
        triggerShutdown(
          `${entry.label} exited unexpectedly (code=${String(code)}, signal=${String(signal)}); stopping remaining services.`,
          exitCode,
        );
      }
      if (remaining <= 0) {
        process.exit(exitCodeToUse);
      }
    });

    entry.child.on('error', (err) => {
      console.error(`[dev] Failed to spawn ${entry.label}:`, err);
      triggerShutdown(`${entry.label} spawn error`, 1);
    });
  }

  const handleSignal = (sig: NodeJS.Signals): void => {
    triggerShutdown(`Received ${sig}; stopping local services...`, 0);
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));
}

main();
