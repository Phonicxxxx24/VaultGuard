import 'dotenv/config';
import {
  buildReceiptBundleHash,
  fetchSolanaMarketSnapshot,
  fetchSolanaTokenPrices,
  getCoinGeckoCacheSize,
} from '../packages/core/src/index';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

async function main(): Promise<void> {
  const envMode = (process.env['COINGECKO_ENV'] ?? 'pro').trim().toLowerCase();
  const proKey = process.env['COINGECKO_PRO_API_KEY']?.trim();
  const demoKey = process.env['COINGECKO_DEMO_API_KEY']?.trim();

  if (envMode === 'demo' ? !(demoKey || proKey) : !proKey) {
    console.error(
      'Missing COINGECKO_PRO_API_KEY in .env. Paste your CoinGecko Analyst/Pro API key into .env and re-run npm run smoke:coingecko.',
    );
    process.exit(1);
  }

  console.log(`=== VaultGuard CoinGecko Smoke Test (env=${envMode}) ===`);
  console.log('Querying live Solana prices, top DEX pools, token info, and pool OHLCV...\n');

  const snapshotRes = await fetchSolanaMarketSnapshot([SOL_MINT, JUP_MINT, USDC_MINT], {
    stablecoinMints: new Set([USDC_MINT]),
    includeOhlcv: true,
  });

  if (snapshotRes.status !== 'OK') {
    console.error(`CoinGecko smoke check FAILED (${snapshotRes.endpoint}): ${snapshotRes.reason}`);
    for (const r of snapshotRes.receipts) {
      console.error(`  Receipt [${r.id}] sha256=${r.sha256} summary=${r.summaryValue}`);
    }
    process.exit(1);
  }

  const labelMap: Record<string, string> = {
    [SOL_MINT]: 'SOL',
    [JUP_MINT]: 'JUP',
    [USDC_MINT]: 'USDC',
  };

  for (const mint of [SOL_MINT, JUP_MINT, USDC_MINT]) {
    const snap = snapshotRes.data[mint];
    const label = labelMap[mint] ?? mint;
    if (!snap || !snap.price) {
      console.error(`Missing live USD price for ${label} (${mint}).`);
      process.exit(1);
    }

    console.log(`[${label}] ${mint}`);
    console.log(`  Price USD:      $${snap.price.priceUsd.toFixed(6)}`);
    if (snap.price.marketCapUsd !== null) {
      console.log(`  Market Cap USD: $${snap.price.marketCapUsd.toLocaleString('en-US')}`);
    }
    if (snap.pools) {
      const top = snap.pools.deepestValidPool;
      console.log(`  Pools Found:    ${snap.pools.pools.length}`);
      if (top) {
        console.log(
          `  Deepest Pool:   ${top.name} (${top.dexId}) | addr=${top.poolAddress}`,
        );
        console.log(
          `  Pool Reserve:   $${top.reserveInUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} | 24h Vol: $${top.volume24hUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
        );
      } else {
        console.error(`No deepest valid pool found for ${label} (${mint}).`);
        process.exit(1);
      }
    }
    if (snap.tokenInfo) {
      console.log(
        `  Token Security: gt_score=${String(snap.tokenInfo.gtScore)}, verified=${String(snap.tokenInfo.gtVerified)}, mintAuth=${String(snap.tokenInfo.mintAuthority)}, freezeAuth=${String(snap.tokenInfo.freezeAuthority)}`,
      );
    }
    if (snap.ohlcvVolatility) {
      console.log(
        `  Pool OHLCV:     ${snap.ohlcvVolatility.candleCount}d candles | 7d realized vol=${snap.ohlcvVolatility.realizedVolatility7dPct?.toFixed(2) ?? 'N/A'}%`,
      );
    }
    console.log('');
  }

  // Verify TTL cache works on repeat query
  const cachedPriceCheck = await fetchSolanaTokenPrices([SOL_MINT, JUP_MINT, USDC_MINT]);
  if (cachedPriceCheck.status !== 'OK') {
    console.error(`Cached price verification failed: ${cachedPriceCheck.reason}`);
    process.exit(1);
  }
  const solCacheHit = cachedPriceCheck.data[SOL_MINT]?.cacheHit ?? false;
  console.log(
    `TTL Cache Check: cacheHit=${String(solCacheHit)}, activeCacheEntries=${getCoinGeckoCacheSize()}`,
  );
  if (!solCacheHit) {
    console.error('Expected repeat fetchSolanaTokenPrices call to hit TTL cache.');
    process.exit(1);
  }

  const bundleSha = buildReceiptBundleHash(snapshotRes.receipts);
  console.log(`\n=== DataReceipts (${snapshotRes.receipts.length}) | bundleSha256=${bundleSha} ===`);
  for (const r of snapshotRes.receipts) {
    console.log(`  - ${r.id} | ${r.endpoint} | ${r.fetchedAtUtc} | sha256=${r.sha256}`);
    console.log(`    summary: ${r.summaryValue}`);
  }
}

main().catch((err) => {
  console.error('Unexpected error in smoke-coingecko:', err);
  process.exit(1);
});
