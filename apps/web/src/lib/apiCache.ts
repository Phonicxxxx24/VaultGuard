import { createRunStore } from '@vaultguard/core';
import type {
  EvaluateApiResponse,
  ProposalTxSignatureLink,
  ProposalsApiResponse,
} from './consoleTypes';
import { findWorkspaceRoot } from './serverContext';

export const API_CACHE_TTL_MS = 10_000;
const MAX_PERSISTED_SNAPSHOTS = 20;

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

export interface LastGoodEntry<T> {
  value: T;
  savedAtUtc: string;
}

type PersistedSnapshotMap<T> = Record<string, LastGoodEntry<T>>;

export class TtlRouteCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly lastGood = new Map<string, LastGoodEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly ttlMs: number;
  private readonly shouldCache: (value: T) => boolean;
  private readonly persistenceFilename?: string;

  constructor(
    shouldCache: (value: T) => boolean,
    ttlMs = API_CACHE_TTL_MS,
    persistenceFilename?: string,
  ) {
    this.shouldCache = shouldCache;
    this.ttlMs = ttlMs;
    this.persistenceFilename = persistenceFilename;
  }

  private getRunStore() {
    return createRunStore({ workspaceRoot: findWorkspaceRoot() });
  }

  private persistLastGoodEntry(key: string, entry: LastGoodEntry<T>): void {
    if (!this.persistenceFilename) {
      return;
    }
    try {
      const runStore = this.getRunStore();
      runStore.updateJsonState<PersistedSnapshotMap<T>>(this.persistenceFilename, {}, (prev) => {
        const next: PersistedSnapshotMap<T> = { ...prev, [key]: entry };
        const entries = Object.entries(next).sort((a, b) =>
          b[1].savedAtUtc.localeCompare(a[1].savedAtUtc),
        );
        return Object.fromEntries(entries.slice(0, MAX_PERSISTED_SNAPSHOTS));
      });
    } catch {
      // Non-fatal: in-memory cache still holds last-good snapshot
    }
  }

  public async getOrLoad(
    key: string,
    forceRefresh: boolean,
    loader: () => Promise<T>,
  ): Promise<{ value: T; cached: boolean }> {
    if (!forceRefresh) {
      const existing = this.store.get(key);
      if (existing && existing.expiresAtMs > Date.now()) {
        return { value: existing.value, cached: true };
      }

      const pending = this.inFlight.get(key);
      if (pending) {
        const value = await pending;
        return { value, cached: false };
      }
    } else {
      this.store.delete(key);
    }

    const promise = (async () => {
      const value = await loader();
      if (this.shouldCache(value)) {
        const entry: LastGoodEntry<T> = {
          value,
          savedAtUtc: new Date().toISOString(),
        };
        this.store.set(key, {
          value,
          expiresAtMs: Date.now() + this.ttlMs,
        });
        this.lastGood.set(key, entry);
        this.persistLastGoodEntry(key, entry);
      }
      return value;
    })();

    this.inFlight.set(key, promise);
    try {
      const value = await promise;
      return { value, cached: false };
    } finally {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    }
  }

  public getLastGood(key: string): LastGoodEntry<T> | null {
    const inMemory = this.lastGood.get(key);
    if (inMemory) {
      return inMemory;
    }
    if (!this.persistenceFilename) {
      return null;
    }
    try {
      const runStore = this.getRunStore();
      const persisted = runStore.readJsonState<PersistedSnapshotMap<T>>(this.persistenceFilename, {});
      const entry = persisted[key] ?? null;
      if (entry) {
        this.lastGood.set(key, entry);
      }
      return entry;
    } catch {
      return null;
    }
  }

  public set(key: string, value: T): void {
    if (this.shouldCache(value)) {
      const entry: LastGoodEntry<T> = {
        value,
        savedAtUtc: new Date().toISOString(),
      };
      this.store.set(key, {
        value,
        expiresAtMs: Date.now() + this.ttlMs,
      });
      this.lastGood.set(key, entry);
      this.persistLastGoodEntry(key, entry);
    }
  }

  public clearMemoryOnly(): void {
    this.store.clear();
    this.lastGood.clear();
  }

  public clearAll(): void {
    this.store.clear();
    this.lastGood.clear();
    if (this.persistenceFilename) {
      try {
        this.getRunStore().writeJsonState(this.persistenceFilename, {});
      } catch {
        // Ignore cleanup failure in restricted envs
      }
    }
  }

  public invalidatePrefix(prefix = ''): void {
    if (!prefix) {
      this.store.clear();
      return;
    }
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }
}

interface GlobalApiCacheState {
  evaluateCache: TtlRouteCache<EvaluateApiResponse>;
  proposalsCache: TtlRouteCache<ProposalsApiResponse>;
  recordedSignaturesByProposal: Map<string, ProposalTxSignatureLink[]>;
}

const globalForApiCache = globalThis as unknown as {
  __vaultguardApiCacheState?: GlobalApiCacheState;
};

function getGlobalCacheState(): GlobalApiCacheState {
  if (!globalForApiCache.__vaultguardApiCacheState) {
    globalForApiCache.__vaultguardApiCacheState = {
      evaluateCache: new TtlRouteCache<EvaluateApiResponse>(
        (res) => res.status === 'OK',
        API_CACHE_TTL_MS,
        'last-good-evaluate.json',
      ),
      proposalsCache: new TtlRouteCache<ProposalsApiResponse>(
        (res) => res.status === 'OK',
        API_CACHE_TTL_MS,
        'last-good-proposals.json',
      ),
      recordedSignaturesByProposal: new Map<string, ProposalTxSignatureLink[]>(),
    };
  }
  return globalForApiCache.__vaultguardApiCacheState;
}

export const evaluateApiCache = getGlobalCacheState().evaluateCache;
export const proposalsApiCache = getGlobalCacheState().proposalsCache;
export const recordedSignaturesByProposal = getGlobalCacheState().recordedSignaturesByProposal;

const PROPOSAL_SIGNATURES_FILENAME = 'proposal-signatures.json';

export function getRecordedProposalTxSignatures(
  proposalPda: string,
  workspaceRoot = findWorkspaceRoot(),
): ProposalTxSignatureLink[] {
  const fromMemory = recordedSignaturesByProposal.get(proposalPda);
  if (fromMemory && fromMemory.length > 0) {
    return fromMemory;
  }
  try {
    const store = createRunStore({ workspaceRoot });
    const persisted = store.readJsonState<Record<string, ProposalTxSignatureLink[]>>(
      PROPOSAL_SIGNATURES_FILENAME,
      {},
    );
    const list = persisted[proposalPda] ?? [];
    if (list.length > 0) {
      recordedSignaturesByProposal.set(proposalPda, list);
    }
    return list;
  } catch {
    return [];
  }
}

export function recordProposalTxSignatures(
  proposalPda: string,
  links: ProposalTxSignatureLink[],
  workspaceRoot = findWorkspaceRoot(),
): void {
  const existing = getRecordedProposalTxSignatures(proposalPda, workspaceRoot);
  const merged = [...existing];
  for (const link of links) {
    if (!link.signature) {
      continue;
    }
    if (!merged.some((item) => item.signature === link.signature)) {
      merged.push(link);
    }
  }
  recordedSignaturesByProposal.set(proposalPda, merged);
  try {
    const store = createRunStore({ workspaceRoot });
    store.updateJsonState<Record<string, ProposalTxSignatureLink[]>>(
      PROPOSAL_SIGNATURES_FILENAME,
      {},
      (prev) => ({
        ...prev,
        [proposalPda]: merged,
      }),
    );
  } catch {
    // Best-effort persistence
  }
}

export function invalidateDevnetApiCaches(): void {
  evaluateApiCache.invalidatePrefix('devnet:');
  proposalsApiCache.invalidatePrefix('devnet:');
}
