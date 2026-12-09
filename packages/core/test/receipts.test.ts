import { describe, expect, it } from 'vitest';
import {
  UnavailableMarketDataError,
  assertAvailableMarketData,
  buildDataReceipt,
  buildReceiptBundleHash,
  canonicalizeJson,
  createUnavailableMarketData,
  formatMemoTag,
  sha256Hex,
  verifyDataReceipt,
} from '../src/index';

describe('Deterministic canonical JSON & SHA-256 DataReceipts', () => {
  it('canonicalizes nested objects deterministically regardless of key insertion order', () => {
    const objA = {
      zeta: 1,
      alpha: {
        d: [3, { y: 'yes', x: 'no' }, 1],
        b: true,
        a: null,
      },
      ignored: undefined,
    };

    const objB = {
      alpha: {
        a: null,
        b: true,
        d: [3, { x: 'no', y: 'yes' }, 1],
      },
      zeta: 1,
    };

    expect(canonicalizeJson(objA)).toBe(canonicalizeJson(objB));
    expect(sha256Hex(canonicalizeJson(objA))).toBe(sha256Hex(canonicalizeJson(objB)));
  });

  it('produces identical DataReceipt SHA-256 for semantically equal payloads and detects tampering', () => {
    const fixedTs = '2026-12-06T12:00:00.000Z';

    const receiptA = buildDataReceipt({
      endpoint: 'onchain.networks.tokens.multi.getAddresses',
      params: { network: 'solana', addresses: 'So111,JUP' },
      payload: {
        data: {
          attributes: {
            token_prices: { JUP: '0.85', So111: '160.00' },
          },
        },
      },
      summaryValue: 'SOL=$160.00, JUP=$0.85',
      fetchedAtUtc: fixedTs,
    });

    const receiptB = buildDataReceipt({
      endpoint: 'onchain.networks.tokens.multi.getAddresses',
      params: { addresses: 'So111,JUP', network: 'solana' },
      payload: {
        data: {
          attributes: {
            token_prices: { So111: '160.00', JUP: '0.85' },
          },
        },
      },
      summaryValue: 'SOL=$160.00, JUP=$0.85',
      fetchedAtUtc: fixedTs,
    });

    expect(receiptA.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(receiptA.sha256).toBe(receiptB.sha256);
    expect(receiptA.id).toBe(receiptB.id);

    expect(
      verifyDataReceipt(receiptA, {
        data: {
          attributes: {
            token_prices: { So111: '160.00', JUP: '0.85' },
          },
        },
      }),
    ).toBe(true);

    // Tampering with a single digit invalidates verification
    expect(
      verifyDataReceipt(receiptA, {
        data: {
          attributes: {
            token_prices: { So111: '160.01', JUP: '0.85' },
          },
        },
      }),
    ).toBe(false);
  });

  it('builds order-invariant bundle hashes and valid SPL Memo receipt tags', () => {
    const r1 = buildDataReceipt({
      endpoint: 'endpoint.a',
      params: { k: 1 },
      payload: { price: 10 },
      summaryValue: '$10.00',
      fetchedAtUtc: '2026-12-06T12:00:00.000Z',
    });
    const r2 = buildDataReceipt({
      endpoint: 'endpoint.b',
      params: { k: 2 },
      payload: { liquidity: 500000 },
      summaryValue: '$500,000.00',
      fetchedAtUtc: '2026-12-06T12:00:00.000Z',
    });

    const h1 = buildReceiptBundleHash([r1, r2]);
    const h2 = buildReceiptBundleHash([r2, r1]);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);

    const memo = formatMemoTag(1, 6, h1);
    expect(memo).toBe(`VG|T1/6|RECEIPT:${h1.slice(0, 16)}`);
    expect(Buffer.byteLength(memo, 'utf8')).toBeLessThanOrEqual(64);
  });

  it('enforces zero-fabrication via explicit UNAVAILABLE market data state', () => {
    const unavailable = createUnavailableMarketData<{ price: number }>(
      'onchain.networks.tokens.pools.getAddress',
      'CoinGecko Analyst rate limit exceeded (429)',
      { network: 'solana', address: 'So111' },
    );

    expect(unavailable.status).toBe('UNAVAILABLE');
    if (unavailable.status !== 'UNAVAILABLE') {
      throw new Error('Expected UNAVAILABLE status');
    }
    expect(unavailable.reason).toContain('429');
    expect(unavailable.receipts).toHaveLength(1);
    expect(unavailable.receipts[0]?.summaryValue).toContain('UNAVAILABLE');

    expect(() => assertAvailableMarketData(unavailable)).toThrowError(UnavailableMarketDataError);
  });
});
