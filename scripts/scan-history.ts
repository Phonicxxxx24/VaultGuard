import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { scanTextForSecrets, type SecretFinding } from '../packages/core/src/storage/secretScan';

interface HistoryScanSummary {
  engine: 'gitleaks' | 'trufflehog' | 'git-log-stream';
  commitsScanned: number;
  findings: Array<{ commit: string; finding: SecretFinding }>;
}

function commandExists(cmd: string): boolean {
  const probe = spawnSync(cmd, ['--version'], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  return !probe.error && probe.status === 0;
}

function tryExternalScanner(repoRoot: string): {
  ran: boolean;
  engine?: 'gitleaks' | 'trufflehog';
  passed?: boolean;
  output?: string;
} {
  if (commandExists('gitleaks')) {
    const res = spawnSync(
      'gitleaks',
      ['detect', '--source', '.', '--log-opts=--all', '--no-banner', '--redact'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      },
    );
    return {
      ran: true,
      engine: 'gitleaks',
      passed: res.status === 0,
      output: `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim(),
    };
  }

  if (commandExists('trufflehog')) {
    const res = spawnSync('trufflehog', ['git', `file://${repoRoot}`, '--only-verified'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    return {
      ran: true,
      engine: 'trufflehog',
      passed: res.status === 0,
      output: `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim(),
    };
  }

  return { ran: false };
}

function sanitizeLineForSecretRules(rawLine: string): string {
  // Never run external scanner match strings raw if binary noise
  return rawLine.length > 4096 ? rawLine.slice(0, 4096) : rawLine;
}

async function scanGitLogHistory(repoRoot: string): Promise<HistoryScanSummary> {
  const findings: Array<{ commit: string; finding: SecretFinding }> = [];
  const commits = new Set<string>();

  const child = spawn(
    'git',
    ['log', '--all', '-p', '--no-ext-diff', '--no-color', '-U0', '--format=__COMMIT__:%H'],
    {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  const rl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  let currentCommit = 'unknown';
  let currentFile = 'unknown';
  let inHunk = false;
  let hunkLineNumber = 0;

  for await (const rawLine of rl) {
    if (rawLine.startsWith('__COMMIT__:')) {
      currentCommit = rawLine.slice('__COMMIT__:'.length).trim() || 'unknown';
      commits.add(currentCommit);
      currentFile = 'unknown';
      inHunk = false;
      continue;
    }

    if (rawLine.startsWith('diff --git ')) {
      inHunk = false;
      continue;
    }

    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice('+++ b/'.length).trim() || currentFile;
      inHunk = false;
      continue;
    }

    if (rawLine.startsWith('--- ')) {
      continue;
    }

    if (rawLine.startsWith('@@ ')) {
      inHunk = true;
      const match = /\+(\d+)/.exec(rawLine);
      hunkLineNumber = match ? Number.parseInt(match[1] ?? '1', 10) : 1;
      continue;
    }

    if (!inHunk) {
      continue;
    }

    if (rawLine.startsWith('+') || rawLine.startsWith('-') || rawLine.startsWith(' ')) {
      const contentLine = sanitizeLineForSecretRules(rawLine.slice(1));
      const lineFindings: SecretFinding[] = [];
      scanTextForSecrets(currentFile, contentLine, false, lineFindings);

      for (const f of lineFindings) {
        // Ignore commit metadata / client-component keyword heuristics in backend files
        if (
          f.rule === 'CLIENT_COMPONENT_SECRET_REFERENCE' ||
          f.rule === 'CLIENT_BUNDLE_SECRET_REFERENCE'
        ) {
          continue;
        }
        findings.push({
          commit: currentCommit,
          finding: {
            ...f,
            line: hunkLineNumber,
          },
        });
      }

      if (!rawLine.startsWith('-')) {
        hunkLineNumber += 1;
      }
    }
  }

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });

  if (exitCode !== 0) {
    throw new Error(`git log history scan failed (exit=${exitCode}): ${stderr.trim()}`);
  }

  return {
    engine: 'git-log-stream',
    commitsScanned: commits.size,
    findings,
  };
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const gitCheck = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (gitCheck.status !== 0 || gitCheck.stdout.trim() !== 'true') {
    console.error(
      'scan:history FAILED: Current directory is not inside a git repository yet. Initialize git and create a commit before running scan:history.',
    );
    process.exit(1);
  }

  const headCheck = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (headCheck.status !== 0) {
    console.error(
      'scan:history FAILED: Git repository has no commits (HEAD does not exist). Create an initial commit first.',
    );
    process.exit(1);
  }

  const external = tryExternalScanner(repoRoot);
  if (external.ran) {
    console.log(external.output);
    if (!external.passed) {
      console.error(
        `History scan FAILED (${external.engine}). Do NOT rewrite git history automatically — rotate any leaked credential immediately.`,
      );
      process.exit(1);
    }
  }

  const summary = await scanGitLogHistory(repoRoot);
  if (summary.findings.length > 0) {
    console.error(
      `History scan FAILED with ${summary.findings.length} finding(s) across ${summary.commitsScanned} commit(s):`,
    );
    for (const item of summary.findings.slice(0, 50)) {
      console.error(
        `  - commit ${item.commit.slice(0, 12)} | ${item.finding.file}:${item.finding.line} [${item.finding.rule}] ${item.finding.detail}`,
      );
    }
    console.error(
      '\nACTION REQUIRED: Secret material detected in git history. Do NOT rewrite git history automatically — rotate every flagged credential immediately.',
    );
    process.exit(1);
  }

  const extNote = external.ran ? `+${external.engine}` : '';
  console.log(
    `History scan PASSED: 0 secret findings across ${summary.commitsScanned} commit(s) (engine=${summary.engine}${extNote}, cwd=${path.basename(repoRoot)}).`,
  );
}

main().catch((err) => {
  console.error('scan:history error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
