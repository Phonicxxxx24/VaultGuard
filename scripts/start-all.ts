import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import dotenv from 'dotenv';
import { createRunStore, findWorkspaceRootDir } from '../packages/core/src/index';

const require = createRequire(import.meta.url);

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
      console.warn(`[start:all] Force-killing ${label} (pid=${String(child.pid)}) after shutdown timeout.`);
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
  }, 3_000).unref();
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

  const webDir = path.join(rootDir, 'apps', 'web');
  const daemonDir = path.join(rootDir, 'apps', 'daemon');
  if (!fs.existsSync(path.join(webDir, '.next'))) {
    console.error(
      '[start:all] apps/web/.next not found. Run `npm run build --workspace=apps/web` before `npm run start:all`.',
    );
    process.exit(1);
  }

  // Ensure DATA_DIR (/data on Railway or ./data/runtime locally) exists cleanly before spawning
  const runStore = createRunStore({ workspaceRoot: rootDir });
  runStore.ensureDir();

  const rawPort = process.env['PORT']?.trim() || process.env['WEB_PORT']?.trim() || '3000';
  const parsedPort = Number(rawPort);
  const webPort =
    Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? String(Math.floor(parsedPort))
      : '3000';
  const host = process.env['HOST']?.trim() || '0.0.0.0';

  const nextBin = require.resolve('next/dist/bin/next', { paths: [webDir, rootDir] });
  const tsxPkgPath = require.resolve('tsx/package.json', { paths: [rootDir, daemonDir] });
  const tsxCli = path.join(path.dirname(tsxPkgPath), 'dist', 'cli.mjs');

  console.log(
    `[start:all] Launching VaultGuard web (${host}:${webPort}) + daemon (DATA_DIR=${runStore.dataDir})...`,
  );

  const webChild = spawn(process.execPath, [nextBin, 'start', '-H', host, '-p', webPort], {
    cwd: webDir,
    env: {
      ...process.env,
      PORT: webPort,
    },
    stdio: 'inherit',
  });

  const daemonChild = spawn(process.execPath, [tsxCli, 'src/index.ts'], {
    cwd: daemonDir,
    env: {
      ...process.env,
    },
    stdio: 'inherit',
  });

  let shuttingDown = false;
  let exitCodeToUse = 0;
  let remaining = 2;

  const triggerShutdown = (reason: string, preferredExitCode: number): void => {
    if (!shuttingDown) {
      shuttingDown = true;
      exitCodeToUse = preferredExitCode;
      console.log(`[start:all] ${reason}`);
      terminateChild(webChild, 'web');
      terminateChild(daemonChild, 'daemon');
    }
  };

  const onChildExit = (
    name: string,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void => {
    remaining -= 1;
    if (!shuttingDown) {
      // If either service exits unexpectedly (even code 0), tear down both & fail non-zero
      const exitCode = code !== null && code !== 0 ? code : 1;
      triggerShutdown(
        `${name} exited unexpectedly (code=${String(code)}, signal=${String(signal)}); shutting down companion process.`,
        exitCode,
      );
    }
    if (remaining <= 0) {
      process.exit(exitCodeToUse);
    }
  };

  webChild.on('exit', (code, signal) => onChildExit('web', code, signal));
  daemonChild.on('exit', (code, signal) => onChildExit('daemon', code, signal));
  webChild.on('error', (err) => {
    console.error('[start:all] Failed to spawn web process:', err);
    triggerShutdown('web spawn error', 1);
  });
  daemonChild.on('error', (err) => {
    console.error('[start:all] Failed to spawn daemon process:', err);
    triggerShutdown('daemon spawn error', 1);
  });

  const handleSignal = (sig: NodeJS.Signals): void => {
    triggerShutdown(`Received ${sig}; forwarding to web and daemon...`, 0);
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));
}

main();
