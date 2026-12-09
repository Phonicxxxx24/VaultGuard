import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface RunStoreOptions {
  dataDir?: string;
  workspaceRoot?: string;
  lockStaleMs?: number;
  lockTimeoutMs?: number;
}

export interface LockFileMetadata {
  pid: number;
  createdAtMs: number;
  createdAtUtc: string;
}

export interface AlertTransitionState {
  lastPolicyStatus: string | null;
  lastOutcomeStatus: string | null;
  inActiveBreach: boolean;
  lastAlertEvent: string | null;
  lastAlertAtUtc: string | null;
  lastAlertProposalIndex: number | null;
  lastAlertExecutedIndex: number | null;
  updatedAtUtc: string;
}

export interface StoredSessionRecord {
  sessionId: string;
  kind: 'mcp' | 'web' | 'daemon' | string;
  createdAtUtc: string;
  lastSeenAtUtc: string;
  expiresAtMs?: number;
  meta?: Record<string, unknown>;
}

const DEFAULT_LOCK_STALE_MS = 30_000;
const DEFAULT_LOCK_TIMEOUT_MS = 10_000;

export function findWorkspaceRootDir(startDir = process.cwd()): string {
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

/**
 * Resolves the writable runtime data directory from DATA_DIR (if set) or <workspaceRoot>/data/runtime.
 */
export function resolveDataDir(options?: { dataDir?: string; workspaceRoot?: string }): string {
  const explicit = options?.dataDir?.trim();
  const envDir = process.env['DATA_DIR']?.trim();
  const root = options?.workspaceRoot ?? findWorkspaceRootDir();
  const configured = explicit || envDir;

  if (configured && configured.length > 0) {
    return path.isAbsolute(configured) ? configured : path.resolve(root, configured);
  }
  return path.join(root, 'data', 'runtime');
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // EPERM means the process exists even if we cannot signal it
    return code === 'EPERM';
  }
}

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  const view = new Int32Array(buf);
  Atomics.wait(view, 0, 0, Math.max(1, ms));
}

function sleepAsync(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(1, ms)));
}

function isLockStale(lockPath: string, staleMs: number): boolean {
  try {
    const stat = fs.statSync(lockPath);
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<LockFileMetadata>;
        if (typeof parsed.createdAtMs === 'number' && Date.now() - parsed.createdAtMs > staleMs) {
          return true;
        }
        if (typeof parsed.pid === 'number' && !isProcessAlive(parsed.pid)) {
          return true;
        }
        return false;
      } catch {
        // Malformed lockfile content; check file mtime
      }
    }
    return Date.now() - stat.mtimeMs > staleMs;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT';
  }
}

/**
 * Acquires an exclusive O_EXCL lockfile with PID/timestamp stale lock recovery (async).
 */
export async function withFileLockAsync<T>(
  lockPath: string,
  fn: () => Promise<T> | T,
  options?: { staleMs?: number; timeoutMs?: number },
): Promise<T> {
  const staleMs = options?.staleMs ?? DEFAULT_LOCK_STALE_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  while (true) {
    try {
      const fd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      try {
        const meta: LockFileMetadata = {
          pid: process.pid,
          createdAtMs: Date.now(),
          createdAtUtc: new Date().toISOString(),
        };
        fs.writeFileSync(fd, JSON.stringify(meta), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw err;
      }

      if (isLockStale(lockPath, staleMs)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // Another process may have already unlinked/replaced it
        }
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lockfile ${path.basename(lockPath)} after ${timeoutMs}ms.`);
      }
      await sleepAsync(15 + Math.floor(Math.random() * 20));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Lockfile already removed
    }
  }
}

/**
 * Acquires an exclusive O_EXCL lockfile with PID/timestamp stale lock recovery (sync).
 */
export function withFileLockSync<T>(
  lockPath: string,
  fn: () => T,
  options?: { staleMs?: number; timeoutMs?: number },
): T {
  const staleMs = options?.staleMs ?? DEFAULT_LOCK_STALE_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  while (true) {
    try {
      const fd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      try {
        const meta: LockFileMetadata = {
          pid: process.pid,
          createdAtMs: Date.now(),
          createdAtUtc: new Date().toISOString(),
        };
        fs.writeFileSync(fd, JSON.stringify(meta), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw err;
      }

      if (isLockStale(lockPath, staleMs)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // Another process may have already unlinked/replaced it
        }
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lockfile ${path.basename(lockPath)} after ${timeoutMs}ms.`);
      }
      sleepSync(15 + Math.floor(Math.random() * 20));
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Lockfile already removed
    }
  }
}

/**
 * Atomically writes file content via a sibling temp file + fsync + rename.
 */
export function atomicWriteFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.tmp.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}`);

  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w', 0o600);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    // Brief retry on Windows transient EPERM/EBUSY when a concurrent reader closes handle
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if ((code === 'EPERM' || code === 'EBUSY') && attempt < 4) {
          sleepSync(15);
          continue;
        }
        throw err;
      }
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup error
      }
    }
  }
}

export class RunStore {
  public readonly dataDir: string;
  public readonly runsPath: string;
  public readonly alertStatePath: string;
  public readonly sessionsPath: string;
  private readonly lockStaleMs: number;
  private readonly lockTimeoutMs: number;

  constructor(options: RunStoreOptions = {}) {
    this.dataDir = resolveDataDir({
      dataDir: options.dataDir,
      workspaceRoot: options.workspaceRoot,
    });
    this.runsPath = path.join(this.dataDir, 'runs.jsonl');
    this.alertStatePath = path.join(this.dataDir, 'alert-state.json');
    this.sessionsPath = path.join(this.dataDir, 'sessions.json');
    this.lockStaleMs = options.lockStaleMs ?? DEFAULT_LOCK_STALE_MS;
    this.lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  }

  public ensureDir(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  public getFilePath(filename: string): string {
    return path.join(this.dataDir, filename);
  }

  private getLockPath(targetPath: string): string {
    return `${targetPath}.lock`;
  }

  /**
   * Appends a JSONL run record under an exclusive O_EXCL lockfile (multi-writer safe).
   */
  public appendRun<T extends object>(record: T): void {
    this.ensureDir();
    const line = `${JSON.stringify(record)}\n`;
    withFileLockSync(
      this.getLockPath(this.runsPath),
      () => {
        fs.appendFileSync(this.runsPath, line, 'utf8');
      },
      { staleMs: this.lockStaleMs, timeoutMs: this.lockTimeoutMs },
    );
  }

  /**
   * Reads run records from runs.jsonl (newest first when limit is provided).
   */
  public readRuns<T extends Record<string, unknown> = Record<string, unknown>>(
    limit?: number,
  ): { runs: T[]; totalCount: number; filePath: string } {
    if (!fs.existsSync(this.runsPath)) {
      return { runs: [], totalCount: 0, filePath: this.runsPath };
    }

    const raw = fs.readFileSync(this.runsPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const parsed: T[] = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line) as T;
        if (obj && typeof obj === 'object') {
          parsed.push(obj);
        }
      } catch {
        // Ignore malformed/partial lines
      }
    }

    const slice =
      limit !== undefined && Number.isFinite(limit) && limit > 0
        ? parsed.slice(-Math.floor(limit)).reverse()
        : parsed.slice().reverse();

    return {
      runs: slice,
      totalCount: parsed.length,
      filePath: this.runsPath,
    };
  }

  public readLastRun<T extends Record<string, unknown> = Record<string, unknown>>(): T | null {
    const { runs } = this.readRuns<T>(1);
    return runs[0] ?? null;
  }

  public readJsonState<T>(filename: string, fallback: T): T {
    const targetPath = this.getFilePath(filename);
    if (!fs.existsSync(targetPath)) {
      return fallback;
    }
    try {
      const raw = fs.readFileSync(targetPath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  public writeJsonState<T>(filename: string, value: T): void {
    this.ensureDir();
    const targetPath = this.getFilePath(filename);
    withFileLockSync(
      this.getLockPath(targetPath),
      () => {
        atomicWriteFileSync(targetPath, `${JSON.stringify(value, null, 2)}\n`);
      },
      { staleMs: this.lockStaleMs, timeoutMs: this.lockTimeoutMs },
    );
  }

  public updateJsonState<T>(
    filename: string,
    fallback: T,
    updater: (current: T) => T,
  ): T {
    this.ensureDir();
    const targetPath = this.getFilePath(filename);
    return withFileLockSync(
      this.getLockPath(targetPath),
      () => {
        let current = fallback;
        if (fs.existsSync(targetPath)) {
          try {
            current = JSON.parse(fs.readFileSync(targetPath, 'utf8')) as T;
          } catch {
            current = fallback;
          }
        }
        const next = updater(current);
        atomicWriteFileSync(targetPath, `${JSON.stringify(next, null, 2)}\n`);
        return next;
      },
      { staleMs: this.lockStaleMs, timeoutMs: this.lockTimeoutMs },
    );
  }

  public readAlertState(): AlertTransitionState {
    return this.readJsonState<AlertTransitionState>('alert-state.json', {
      lastPolicyStatus: null,
      lastOutcomeStatus: null,
      inActiveBreach: false,
      lastAlertEvent: null,
      lastAlertAtUtc: null,
      lastAlertProposalIndex: null,
      lastAlertExecutedIndex: null,
      updatedAtUtc: new Date(0).toISOString(),
    });
  }

  public writeAlertState(state: AlertTransitionState): void {
    this.writeJsonState('alert-state.json', state);
  }

  public updateAlertState(
    updater: (current: AlertTransitionState) => AlertTransitionState,
  ): AlertTransitionState {
    return this.updateJsonState<AlertTransitionState>(
      'alert-state.json',
      {
        lastPolicyStatus: null,
        lastOutcomeStatus: null,
        inActiveBreach: false,
        lastAlertEvent: null,
        lastAlertAtUtc: null,
        lastAlertProposalIndex: null,
        lastAlertExecutedIndex: null,
        updatedAtUtc: new Date(0).toISOString(),
      },
      updater,
    );
  }

  public listSessions(): Record<string, StoredSessionRecord> {
    const map = this.readJsonState<Record<string, StoredSessionRecord>>('sessions.json', {});
    const now = Date.now();
    const active: Record<string, StoredSessionRecord> = {};
    for (const [key, entry] of Object.entries(map)) {
      if (!entry.expiresAtMs || entry.expiresAtMs > now) {
        active[key] = entry;
      }
    }
    return active;
  }

  public getSession(sessionId: string): StoredSessionRecord | null {
    const sessions = this.listSessions();
    return sessions[sessionId] ?? null;
  }

  public upsertSession(session: StoredSessionRecord): void {
    const now = Date.now();
    this.updateJsonState<Record<string, StoredSessionRecord>>('sessions.json', {}, (current) => {
      const next: Record<string, StoredSessionRecord> = {};
      for (const [k, v] of Object.entries(current)) {
        if (!v.expiresAtMs || v.expiresAtMs > now) {
          next[k] = v;
        }
      }
      next[session.sessionId] = session;
      return next;
    });
  }

  public deleteSession(sessionId: string): void {
    this.updateJsonState<Record<string, StoredSessionRecord>>('sessions.json', {}, (current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
  }
}

export function createRunStore(options?: RunStoreOptions): RunStore {
  return new RunStore(options);
}
