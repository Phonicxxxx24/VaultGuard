import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  SERVER_ONLY_SECRETS,
  scanTextForSecrets,
  type SecretFinding as Finding,
} from '../packages/core/src/storage/secretScan';

const ROOT_DIR = process.cwd();

const REQUIRED_GITIGNORE_ENTRIES = [
  '.env',
  '.env.*',
  '!.env.example',
  '.agents/',
  'keys/',
  '*.keypair.json',
  'node_modules/',
  'dist/',
  '.next/',
  'data/runtime/',
  'policy.config.json',
];

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.next',
  '.next-dev',
  'out',
  'coverage',
  '.agents',
  'keys',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
]);

function normalizeRel(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function isIgnoredFallbackPath(relPath: string): boolean {
  const parts = relPath.split('/');
  if (parts.some((part) => IGNORED_DIRS.has(part))) {
    return true;
  }
  if (relPath === 'data/runtime' || relPath.startsWith('data/runtime/')) {
    return true;
  }
  const base = path.posix.basename(relPath);
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.production.example')) {
    return true;
  }
  if (base.endsWith('.keypair.json') || base === 'policy.config.json' || base.endsWith('.log')) {
    return true;
  }
  return false;
}

function isForbiddenTrackedPath(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.production.example')) {
    return true;
  }
  if (relPath === 'keys' || relPath.startsWith('keys/')) {
    return true;
  }
  if (relPath === '.agents' || relPath.startsWith('.agents/')) {
    return true;
  }
  if (base.endsWith('.keypair.json') || relPath === 'policy.config.json') {
    return true;
  }
  if (relPath === 'data/runtime' || relPath.startsWith('data/runtime/')) {
    return true;
  }
  return false;
}

function walkDir(dir: string, out: string[]): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = normalizeRel(path.relative(ROOT_DIR, abs));
    if (entry.isDirectory()) {
      if (!isIgnoredFallbackPath(`${rel}/`)) {
        walkDir(abs, out);
      }
    } else if (entry.isFile()) {
      if (!isIgnoredFallbackPath(rel)) {
        out.push(rel);
      }
    }
  }
}

function walkAllFiles(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) {
    return;
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAllFiles(abs, out);
    } else if (entry.isFile()) {
      out.push(normalizeRel(path.relative(ROOT_DIR, abs)));
    }
  }
}

function getTargetFiles(): { files: string[]; gitTracked: boolean } {
  try {
    const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();

    if (inside === 'true') {
      const raw = execFileSync('git', ['ls-files', '-z'], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
      });
      const tracked = raw
        .split('\0')
        .map((f) => f.trim())
        .filter((f) => f.length > 0);
      return { files: tracked, gitTracked: true };
    }
  } catch {
    // Not a git repository yet; fall back to non-ignored workspace scan.
  }

  const files: string[] = [];
  walkDir(ROOT_DIR, files);
  return { files, gitTracked: false };
}

function checkGitignore(findings: Finding[]): void {
  const gitignorePath = path.join(ROOT_DIR, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    findings.push({
      file: '.gitignore',
      line: 1,
      rule: 'MISSING_GITIGNORE',
      detail: 'Root .gitignore file is missing.',
    });
    return;
  }

  const lines = fs
    .readFileSync(gitignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const lineSet = new Set(lines);
  for (const required of REQUIRED_GITIGNORE_ENTRIES) {
    if (!lineSet.has(required)) {
      findings.push({
        file: '.gitignore',
        line: 1,
        rule: 'INCOMPLETE_GITIGNORE',
        detail: `Missing required .gitignore entry: ${required}`,
      });
    }
  }
}

function checkEnvTemplates(findings: Finding[]): void {
  const templates = [
    { rel: '.env.example', required: true },
    { rel: '.env.production.example', required: false },
  ];

  for (const tpl of templates) {
    const absPath = path.join(ROOT_DIR, tpl.rel);
    if (!fs.existsSync(absPath)) {
      if (tpl.required) {
        findings.push({
          file: tpl.rel,
          line: 1,
          rule: 'MISSING_ENV_EXAMPLE',
          detail: `${tpl.rel} is missing.`,
        });
      }
      continue;
    }

    const lines = fs.readFileSync(absPath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = (lines[i] ?? '').trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      const eqIndex = line.indexOf('=');
      if (eqIndex === -1) {
        continue;
      }
      const key = line.slice(0, eqIndex).trim();
      const val = line.slice(eqIndex + 1).trim();
      if (SERVER_ONLY_SECRETS.includes(key) && val.length > 0) {
        findings.push({
          file: tpl.rel,
          line: i + 1,
          rule: 'NON_EMPTY_ENV_EXAMPLE_SECRET',
          detail: `${key} must be an empty placeholder in ${tpl.rel}.`,
        });
      }
    }
  }
}

function scanFileContent(relPath: string, isBuildArtifact: boolean, findings: Finding[]): void {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return;
  }

  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) {
    return;
  }

  const stat = fs.statSync(absPath);
  if (stat.size > 2 * 1024 * 1024) {
    return;
  }

  const content = fs.readFileSync(absPath, 'utf8');
  scanTextForSecrets(relPath, content, isBuildArtifact, findings);
}

function main(): void {
  const findings: Finding[] = [];

  checkGitignore(findings);
  checkEnvTemplates(findings);

  const { files, gitTracked } = getTargetFiles();

  for (const relPath of files) {
    if (gitTracked && isForbiddenTrackedPath(relPath)) {
      findings.push({
        file: relPath,
        line: 1,
        rule: 'FORBIDDEN_TRACKED_FILE',
        detail: 'Sensitive or runtime-only path is tracked by git.',
      });
      continue;
    }
    scanFileContent(relPath, false, findings);
  }

  const nextStaticFiles: string[] = [];
  walkAllFiles(path.join(ROOT_DIR, 'apps', 'web', '.next', 'static'), nextStaticFiles);
  for (const relPath of nextStaticFiles) {
    scanFileContent(relPath, true, findings);
  }

  const totalScanned = files.length + nextStaticFiles.length;
  if (findings.length > 0) {
    console.error(`Secret check FAILED with ${findings.length} finding(s) across ${totalScanned} file(s):`);
    for (const f of findings) {
      console.error(`  - ${f.file}:${f.line} [${f.rule}] ${f.detail}`);
    }
    process.exit(1);
  }

  console.log(
    `Secret check PASSED: 0 findings across ${totalScanned} file(s) (mode=${gitTracked ? 'git-tracked' : 'workspace-walk'}${nextStaticFiles.length > 0 ? `+${nextStaticFiles.length} .next/static` : ''}).`,
  );
}

const isDirectCliExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  path.basename(process.argv[1]).toLowerCase() === 'check-secrets.ts';

if (isDirectCliExecution) {
  main();
}
