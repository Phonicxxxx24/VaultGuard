import { createHash } from 'node:crypto';
import type { DataReceipt } from './types';

export type MarketDataAvailability<T> =
  | {
      status: 'OK';
      data: T;
      receipts: DataReceipt[];
    }
  | {
      status: 'UNAVAILABLE';
      endpoint: string;
      reason: string;
      receipts: DataReceipt[];
    };

export class UnavailableMarketDataError extends Error {
  public readonly endpoint: string;
  public readonly receipts: DataReceipt[];

  constructor(endpoint: string, reason: string, receipts: DataReceipt[] = []) {
    super(`Market data unavailable at ${endpoint}: ${reason}`);
    this.name = 'UnavailableMarketDataError';
    this.endpoint = endpoint;
    this.receipts = receipts;
  }
}

function canonicalizeValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return 'null';
    }
    const normalized = Object.is(value, -0) ? 0 : value;
    return JSON.stringify(normalized);
  }

  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString());
  }

  if (typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalizeValue(item));
    return `[${items.join(',')}]`;
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const entries: string[] = [];

    for (const key of sortedKeys) {
      const propVal = record[key];
      if (propVal === undefined || typeof propVal === 'function' || typeof propVal === 'symbol') {
        continue;
      }
      entries.push(`${JSON.stringify(key)}:${canonicalizeValue(propVal)}`);
    }

    return `{${entries.join(',')}}`;
  }

  return 'null';
}

/**
 * Produces a deterministic, key-sorted canonical JSON representation.
 */
export function canonicalizeJson(value: unknown): string {
  return canonicalizeValue(value);
}

/**
 * Computes a lowercase hex SHA-256 digest of a UTF-8 string or byte buffer.
 */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export interface BuildDataReceiptInput {
  endpoint: string;
  params: Record<string, unknown>;
  payload: unknown;
  summaryValue: string;
  fetchedAtUtc?: string;
  idPrefix?: string;
}

/**
 * Builds a provenance DataReceipt hashing canonical { endpoint, params, payload }.
 */
export function buildDataReceipt(input: BuildDataReceiptInput): DataReceipt {
  const fetchedAtUtc = input.fetchedAtUtc ?? new Date().toISOString();
  const canonicalPayload = canonicalizeJson({
    endpoint: input.endpoint,
    params: input.params,
    payload: input.payload,
  });
  const sha256 = sha256Hex(canonicalPayload);
  const prefix = input.idPrefix ?? 'rcpt';

  return {
    id: `${prefix}_${sha256.slice(0, 12)}`,
    endpoint: input.endpoint,
    params: JSON.parse(canonicalizeJson(input.params)) as Record<string, unknown>,
    fetchedAtUtc,
    summaryValue: input.summaryValue,
    sha256,
  };
}

/**
 * Verifies that a DataReceipt's SHA-256 matches the supplied raw payload.
 */
export function verifyDataReceipt(receipt: DataReceipt, payload: unknown): boolean {
  const expected = sha256Hex(
    canonicalizeJson({
      endpoint: receipt.endpoint,
      params: receipt.params,
      payload,
    }),
  );
  return receipt.sha256 === expected;
}

/**
 * Computes a composite SHA-256 digest over a list of DataReceipts (order-invariant).
 */
export function buildReceiptBundleHash(receipts: readonly DataReceipt[]): string {
  const hashes = receipts.map((r) => r.sha256).sort();
  return sha256Hex(canonicalizeJson({ receiptHashes: hashes }));
}

/**
 * Formats the onchain SPL Memo receipt reference: VG|T1/N|RECEIPT:<sha256_16>.
 */
export function formatMemoTag(
  trancheNumber: number,
  totalTranches: number,
  receiptOrBundleSha256: string,
): string {
  const shortHash = receiptOrBundleSha256.slice(0, 16);
  return `VG|T${trancheNumber}/${totalTranches}|RECEIPT:${shortHash}`;
}

export function createUnavailableMarketData<T>(
  endpoint: string,
  reason: string,
  params: Record<string, unknown> = {},
): MarketDataAvailability<T> {
  const receipt = buildDataReceipt({
    endpoint,
    params,
    payload: { status: 'UNAVAILABLE', reason },
    summaryValue: `UNAVAILABLE: ${reason}`,
    idPrefix: 'unavail',
  });

  return {
    status: 'UNAVAILABLE',
    endpoint,
    reason,
    receipts: [receipt],
  };
}

export function assertAvailableMarketData<T>(
  result: MarketDataAvailability<T>,
): { data: T; receipts: DataReceipt[] } {
  if (result.status !== 'OK') {
    throw new UnavailableMarketDataError(result.endpoint, result.reason, result.receipts);
  }
  return { data: result.data, receipts: result.receipts };
}
