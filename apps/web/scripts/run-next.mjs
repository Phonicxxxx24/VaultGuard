import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import dotenv from 'dotenv';

const require = createRequire(import.meta.url);
const nextBin = require.resolve('next/dist/bin/next');

function findWorkspaceRoot(startDir = process.cwd()) {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(current, 'policy.config.json')) ||
      fs.existsSync(path.join(current, 'policy.config.example.json'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

const rootDir = findWorkspaceRoot();
if (process.env['VAULTGUARD_SKIP_DOTENV']?.trim() !== '1') {
  const customEnv = process.env['VAULTGUARD_ENV_FILE']?.trim();
  const rootEnvPath = customEnv ? path.resolve(customEnv) : path.join(rootDir, '.env');
  if (fs.existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath, override: false });
  }
}

const rawArgs = process.argv.slice(2);
const subcommand = rawArgs[0] || 'start';
const restArgs = rawArgs.slice(1);
const hasExplicitPort = restArgs.some(
  (arg) => arg === '-p' || arg === '--port' || arg.startsWith('--port='),
);
const hasExplicitHost = restArgs.some(
  (arg) => arg === '-H' || arg === '--hostname' || arg.startsWith('--hostname='),
);

const rawPort = process.env['PORT']?.trim() || process.env['WEB_PORT']?.trim() || '3000';
const resolvedPort = Number(rawPort);
const portStr =
  Number.isFinite(resolvedPort) && resolvedPort > 0 && resolvedPort <= 65535
    ? String(Math.floor(resolvedPort))
    : '3000';
const hostArgs =
  subcommand === 'start' && !hasExplicitHost
    ? ['-H', process.env['HOST']?.trim() || '0.0.0.0']
    : [];

const nextArgs = [
  nextBin,
  subcommand,
  ...hostArgs,
  ...(hasExplicitPort ? [] : ['-p', portStr]),
  ...restArgs,
];
const child = spawn(process.execPath, nextArgs, {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: portStr,
  },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
