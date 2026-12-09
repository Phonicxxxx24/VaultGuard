import { canonicalizeJson, createRunStore, type DataReceipt } from '@vaultguard/core';

export interface StoredReceiptRecord {
  receipt: DataReceipt;
  canonicalJson: string;
  storedAtUtc: string;
}

const DEFAULT_MAX_RECEIPTS = 500;
const RECEIPTS_FILENAME = 'mcp-receipts.json';

class BoundedReceiptStore {
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_RECEIPTS) {
    this.maxEntries = maxEntries;
  }

  private getStore() {
    return createRunStore();
  }

  private readMap(): Map<string, StoredReceiptRecord> {
    const raw = this.getStore().readJsonState<StoredReceiptRecord[]>(RECEIPTS_FILENAME, []);
    const map = new Map<string, StoredReceiptRecord>();
    for (const item of raw) {
      if (item?.receipt?.id) {
        map.set(item.receipt.id, item);
      }
    }
    return map;
  }

  public saveMany(receipts: readonly DataReceipt[]): void {
    if (receipts.length === 0) {
      return;
    }
    const now = new Date().toISOString();
    this.getStore().updateJsonState<StoredReceiptRecord[]>(RECEIPTS_FILENAME, [], (current) => {
      const entries = new Map<string, StoredReceiptRecord>();
      for (const item of current) {
        if (item?.receipt?.id) {
          entries.set(item.receipt.id, item);
        }
      }

      for (const receipt of receipts) {
        if (entries.has(receipt.id)) {
          entries.delete(receipt.id);
        } else if (entries.size >= this.maxEntries) {
          const oldestKey = entries.keys().next().value;
          if (oldestKey !== undefined) {
            entries.delete(oldestKey);
          }
        }
        entries.set(receipt.id, {
          receipt,
          canonicalJson: canonicalizeJson(receipt),
          storedAtUtc: now,
        });
      }

      return Array.from(entries.values());
    });
  }

  public get(id: string): StoredReceiptRecord | undefined {
    return this.readMap().get(id);
  }

  public list(): StoredReceiptRecord[] {
    return Array.from(this.readMap().values()).reverse();
  }

  public size(): number {
    return this.readMap().size;
  }

  public clear(): void {
    this.getStore().writeJsonState(RECEIPTS_FILENAME, []);
  }
}

export const receiptStore = new BoundedReceiptStore();
