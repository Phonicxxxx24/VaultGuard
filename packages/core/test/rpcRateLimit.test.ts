import { describe, expect, it } from 'vitest';
import {
  RpcRateLimiter,
  createRateLimitedRpcFetch,
  parseRetryAfterMs,
} from '../src/solana/connection';

describe('Solana RPC rate-limit protection', () => {
  it('caps in-flight concurrent calls at 2 and enforces minimum request spacing', async () => {
    const limiter = new RpcRateLimiter({ maxConcurrent: 2, minSpacingMs: 30 });
    let active = 0;
    let maxObservedActive = 0;
    const startTimes: number[] = [];

    const rpcFetch = createRateLimitedRpcFetch('https://api.devnet.solana.com', {
      limiter,
      baseFetch: async () => {
        active += 1;
        maxObservedActive = Math.max(maxObservedActive, active);
        startTimes.push(Date.now());
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return new Response(JSON.stringify({ jsonrpc: '2.0', result: 1, id: 1 }), { status: 200 });
      },
    });

    await Promise.all(Array.from({ length: 6 }, () => rpcFetch('https://api.devnet.solana.com')));

    expect(maxObservedActive).toBeLessThanOrEqual(2);
    expect(startTimes).toHaveLength(6);
    for (let i = 1; i < startTimes.length; i++) {
      expect(startTimes[i]! - startTimes[i - 1]!).toBeGreaterThanOrEqual(20);
    }
  });

  it('retries HTTP 429 up to 4 times with exponential backoff and respects Retry-After', async () => {
    let nowMs = 1_000_000;
    const limiter = new RpcRateLimiter({
      maxConcurrent: 2,
      minSpacingMs: 0,
      nowFn: () => nowMs,
    });
    const recordedSleeps: number[] = [];
    let attempts = 0;

    const rpcFetch = createRateLimitedRpcFetch('https://api.devnet.solana.com', {
      limiter,
      maxRetries: 4,
      baseBackoffMs: 500,
      maxJitterMs: 100,
      sleepFn: async (ms) => {
        recordedSleeps.push(ms);
        nowMs += ms;
      },
      baseFetch: async () => {
        attempts += 1;
        if (attempts <= 3) {
          return new Response('Too Many Requests', {
            status: 429,
            headers: attempts === 1 ? { 'retry-after': '2' } : undefined,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const response = await rpcFetch('https://api.devnet.solana.com');
    expect(response.status).toBe(200);
    expect(attempts).toBe(4);
    expect(recordedSleeps).toHaveLength(3);
    // Attempt 0 respected Retry-After: 2 -> >= 2000ms
    expect(recordedSleeps[0]!).toBeGreaterThanOrEqual(2000);
    // Attempt 1: 500 * 2^1 = 1000..1100ms
    expect(recordedSleeps[1]!).toBeGreaterThanOrEqual(1000);
    // Attempt 2: 500 * 2^2 = 2000..2100ms
    expect(recordedSleeps[2]!).toBeGreaterThanOrEqual(2000);
  });

  it('returns 429 after exhausting 4 retries', async () => {
    let nowMs = 1_000_000;
    const limiter = new RpcRateLimiter({
      maxConcurrent: 2,
      minSpacingMs: 0,
      nowFn: () => nowMs,
    });
    const recordedSleeps: number[] = [];
    let attempts = 0;

    const rpcFetch = createRateLimitedRpcFetch('https://api.devnet.solana.com', {
      limiter,
      maxRetries: 4,
      baseBackoffMs: 500,
      maxJitterMs: 0,
      sleepFn: async (ms) => {
        recordedSleeps.push(ms);
        nowMs += ms;
      },
      baseFetch: async () => {
        attempts += 1;
        return new Response('rate limited', { status: 429 });
      },
    });

    const response = await rpcFetch('https://api.devnet.solana.com');
    expect(response.status).toBe(429);
    expect(attempts).toBe(5);
    expect(recordedSleeps).toEqual([500, 1000, 2000, 4000]);
    expect(parseRetryAfterMs('3')).toBe(3000);
  });
});
