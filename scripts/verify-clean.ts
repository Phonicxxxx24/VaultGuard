import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function buildCleanSubprocessEnv(tempDataDir: string): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {
    DATA_DIR: tempDataDir,
    VAULTGUARD_SKIP_DOTENV: '1',
    CI: process.env['CI'] ?? 'true',
  };

  for (const key of [
    'PATH',
    'Path',
    'PATHEXT',
    'SystemRoot',
    'SYSTEMROOT',
    'COMSPEC',
    'ComSpec',
    'WINDIR',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'TMP',
    'TEMP',
    'TMPDIR',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMFILES',
    'ProgramFiles',
    'ProgramW6432',
    'CommonProgramFiles',
    'LANG',
    'TERM',
    'npm_config_cache',
  ]) {
    if (process.env[key] !== undefined) {
      clean[key] = process.env[key];
    }
  }

  return clean;
}

function runStep(
  label: string,
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): void {
  console.log(`\n[verify:clean] Running: ${label} (${command} ${args.join(' ')})...`);
  const res = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`Step "${label}" failed with exit code ${String(res.status)}`);
  }
}

function removeDirWithRetry(dirPath: string): void {
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    }
  }
}

function main(): void {
  const repoRoot = process.cwd();

  const gitCheck = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (gitCheck.status !== 0) {
    console.error(
      'verify:clean FAILED: No committed HEAD exists. Commit .gitignore, .gitattributes, package-lock.json, and source files before running verify:clean.',
    );
    process.exit(1);
  }
  const headSha = gitCheck.stdout.trim();

  const dirtyCheck = spawnSync('git', ['status', '--porcelain'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (dirtyCheck.stdout.trim().length > 0) {
    console.warn(
      '[verify:clean] Note: Working tree has uncommitted modifications; cloning committed HEAD only.',
    );
  }

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultguard-verify-clean-'));
  const cloneDir = path.join(tmpBase, 'clone');
  const tempDataDir = path.join(tmpBase, 'data-runtime');
  fs.mkdirSync(tempDataDir, { recursive: true });

  const npmCmd = 'npm';
  const npxCmd = 'npx';
  const cleanEnv = buildCleanSubprocessEnv(tempDataDir);

  try {
    console.log(
      `=== VaultGuard Clean Clone Verification (HEAD=${headSha.slice(0, 12)}) ===`,
    );

    const cloneRes = spawnSync(
      'git',
      ['clone', '--no-local', '--depth', '1', repoRoot, cloneDir],
      {
        cwd: repoRoot,
        stdio: 'inherit',
      },
    );
    if (cloneRes.status !== 0) {
      throw new Error(`git clone HEAD failed with exit code ${String(cloneRes.status)}`);
    }

    for (const forbidden of ['.env', 'keys', 'policy.config.json', 'data/runtime']) {
      if (fs.existsSync(path.join(cloneDir, forbidden))) {
        throw new Error(
          `Clean clone unexpectedly contains ignored/sensitive file or directory: ${forbidden}`,
        );
      }
    }

    runStep('npm ci', npmCmd, ['ci'], cloneDir, cleanEnv);
    runStep('check:secrets', npmCmd, ['run', 'check:secrets'], cloneDir, cleanEnv);
    runStep('tsc --noEmit', npxCmd, ['tsc', '--noEmit'], cloneDir, cleanEnv);
    runStep('npm test', npmCmd, ['test'], cloneDir, cleanEnv);
    runStep(
      'web build',
      npmCmd,
      ['run', 'build', '--workspace=apps/web'],
      cloneDir,
      cleanEnv,
    );

    console.log(
      `\n[verify:clean] PASSED: Clean clone from HEAD (${headSha.slice(0, 12)}) passed npm ci, check:secrets, tsc --noEmit, npm test, and web build.`,
    );
  } finally {
    removeDirWithRetry(tmpBase);
  }
}

try {
  main();
} catch (err) {
  console.error(
    '\n[verify:clean] FAILED:',
    err instanceof Error ? err.message : String(err),
  );
  process.exit(1);
}
