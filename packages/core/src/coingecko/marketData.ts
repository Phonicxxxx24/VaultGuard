import Coingecko from '@coingecko/coingecko-typescript';
import {
  buildDataReceipt,
  createUnavailableMarketData,
  type MarketDataAvailability,
} from '../receipts';
import type { DataReceipt } from '../types';
import {
  CoinGeckoConfigError,
  INFO_AND_OHLCV_TTL_MS,
  PRICE_AND_POOL_TTL_MS,
  getCoinGeckoClient,
  withCoinGeckoCache,
} from './client';

/**
 * Verified @coingecko/coingecko-typescript SDK methods used in this module
 * (verified against coingecko-docs MCP server and installed .d.ts definitions):
 *
 * 1. Solana multi-token onchain prices:
 *    client.onchain.simple.networks.tokenPrice.getAddresses(
 *      addresses: string,
 *      params: Coingecko.Onchain.Simple.Networks.TokenPriceGetAddressesParams,
 *      options?: Coingecko.RequestOptions,
 *    ) -> APIPromise<Coingecko.Onchain.Simple.Networks.TokenPriceGetAddressesResponse>
 *
 * 2. Solana top pools by token address:
 *    client.onchain.networks.tokens.pools.get(
 *      tokenAddress: string,
 *      params: Coingecko.Onchain.Networks.Tokens.PoolGetParams,
 *      options?: Coingecko.RequestOptions,
 *    ) -> APIPromise<Coingecko.Onchain.Networks.Tokens.PoolGetResponse>
 *
 * 3. Solana token info & security metadata / token data:
 *    client.onchain.networks.tokens.info.get(
 *      address: string,
 *      params: Coingecko.Onchain.Networks.Tokens.InfoGetParams,
 *      options?: Coingecko.RequestOptions,
 *    ) -> APIPromise<Coingecko.Onchain.Networks.Tokens.InfoGetResponse>
 *
 *    client.onchain.networks.tokens.getAddress(
 *      address: string,
 *      params: Coingecko.Onchain.Networks.Tokens.TokenGetAddressParams,
 *      options?: Coingecko.RequestOptions,
 *    ) -> APIPromise<Coingecko.Onchain.Networks.Tokens.TokenGetAddressResponse>
 *
 * 4. Solana pool OHLCV:
 *    client.onchain.networks.pools.ohlcv.getTimeframe(
 *      timeframe: 'day' | 'hour' | 'minute' | 'second',
 *      params: Coingecko.Onchain.Networks.Pools.OhlcvGetTimeframeParams,
 *      options?: Coingecko.RequestOptions,
 *    ) -> APIPromise<Coingecko.Onchain.Networks.Pools.OhlcvGetTimeframeResponse>
 */

export interface SolanaTokenPricePoint {
  mint: string;
  priceUsd: number;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  totalReserveInUsd: number | null;
  cacheHit: boolean;
  receiptId?: string;
}

export interface SolanaPoolSnapshot {
  poolAddress: string;
  name: string;
  dexId: string;
  reserveInUsd: number;
  volume24hUsd: number;
  tokenPriceUsd: number | null;
  baseTokenId: string | null;
  quoteTokenId: string | null;
  poolCreatedAt: string;
}

export interface SolanaTokenPoolsSummary {
  mint: string;
  pools: SolanaPoolSnapshot[];
  deepestValidPool: SolanaPoolSnapshot | null;
  cacheHit: boolean;
  receiptId?: string;
}

export interface SolanaTokenSecurityInfo {
  mint: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  coingeckoCoinId: string | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  isHoneypot: boolean | string | null;
  mintAuthority: string | null;
  mintAuthorityActive: boolean | null;
  freezeAuthority: string | null;
  top10HolderPercent: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  priceUsd: number | null;
  totalReserveInUsd: number | null;
  volume24hUsd: number | null;
  cacheHit: boolean;
  tokenInfoReceiptId?: string | null;
}

export interface PoolOhlcvVolatility {
  poolAddress: string;
  timeframe: 'day' | 'hour';
  candleCount: number;
  latestCloseUsd: number | null;
  realizedVolatility7dPct: number | null;
  annualizedVolatilityPct: number | null;
  medianDailyVolume7dUsd: number | null;
  cacheHit: boolean;
  ohlcvReceiptId?: string | null;
}

export interface SolanaAssetMarketSnapshot {
  mint: string;
  price: SolanaTokenPricePoint | null;
  pools: SolanaTokenPoolsSummary | null;
  tokenInfo: SolanaTokenSecurityInfo | null;
  ohlcvVolatility: PoolOhlcvVolatility | null;
  spotPriceReceiptId: string | null;
  poolReceiptId: string | null;
  tokenInfoReceiptId: string | null;
  ohlcvReceiptId: string | null;
}

function parseFinitePositive(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return num;
}

function parseMintAuthorityActive(raw: string | null | undefined): boolean | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'no' || normalized === 'false' || normalized === 'none' || normalized === 'null') {
    return false;
  }
  if (normalized === 'yes' || normalized === 'true' || normalized.length >= 32) {
    return true;
  }
  return null;
}

function computeMedian(values: readonly number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (valid.length === 0) {
    return null;
  }
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) {
    return valid[mid] ?? null;
  }
  const left = valid[mid - 1];
  const right = valid[mid];
  if (left === undefined || right === undefined) {
    return null;
  }
  return (left + right) / 2;
}

function parseFiniteNonNegative(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return num;
}

function lookupRecordCaseInsensitive(
  record: Record<string, string> | undefined,
  mint: string,
): string | undefined {
  if (!record) {
    return undefined;
  }
  if (mint in record) {
    return record[mint];
  }
  const lower = mint.toLowerCase();
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

function describeCoinGeckoError(err: unknown): string {
  if (err instanceof CoinGeckoConfigError) {
    return err.message;
  }
  if (err instanceof Coingecko.RateLimitError) {
    return `CoinGecko rate limit exceeded (429): ${err.message}`;
  }
  if (err instanceof Coingecko.AuthenticationError) {
    return `CoinGecko authentication failed (401): ${err.message}`;
  }
  if (err instanceof Coingecko.PermissionDeniedError) {
    return `CoinGecko plan permission denied (403): ${err.message}`;
  }
  if (err instanceof Coingecko.NotFoundError) {
    return `CoinGecko resource not found (404): ${err.message}`;
  }
  if (err instanceof Coingecko.APIError) {
    return `CoinGecko API error (${String(err.status ?? 'unknown')}): ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

/**
 * Fetches live USD prices for Solana SPL mints using:
 * client.onchain.simple.networks.tokenPrice.getAddresses
 */
export async function fetchSolanaTokenPrices(
  mints: readonly string[],
): Promise<MarketDataAvailability<Record<string, SolanaTokenPricePoint>>> {
  const uniqueMints = Array.from(new Set(mints.map((m) => m.trim()).filter((m) => m.length > 0)));
  const endpoint = 'onchain.simple.networks.tokenPrice.getAddresses';

  if (uniqueMints.length === 0) {
    return createUnavailableMarketData(endpoint, 'No Solana mint addresses provided.');
  }

  const addressesCsv = uniqueMints.join(',');
  const params: Coingecko.Onchain.Simple.Networks.TokenPriceGetAddressesParams = {
    network: 'solana',
    include_market_cap: true,
    mcap_fdv_fallback: true,
    include_24hr_vol: true,
    include_total_reserve_in_usd: true,
  };

  const cacheKey = `prices:solana:${uniqueMints.slice().sort().join(',')}`;

  try {
    const client = getCoinGeckoClient();
    const { result, cacheHit } = await withCoinGeckoCache(
      cacheKey,
      PRICE_AND_POOL_TTL_MS,
      async () => {
        const response = await client.onchain.simple.networks.tokenPrice.getAddresses(
          addressesCsv,
          params,
        );

        const attrs = response.data.attributes;
        const points: Record<string, SolanaTokenPricePoint> = {};
        const summaryParts: string[] = [];

        for (const mint of uniqueMints) {
          const rawPrice = lookupRecordCaseInsensitive(attrs.token_prices, mint);
          const priceUsd = parseFinitePositive(rawPrice);
          if (priceUsd === null) {
            continue;
          }

          const point: SolanaTokenPricePoint = {
            mint,
            priceUsd,
            marketCapUsd: parseFiniteNonNegative(
              lookupRecordCaseInsensitive(attrs.market_cap_usd, mint),
            ),
            volume24hUsd: parseFiniteNonNegative(
              lookupRecordCaseInsensitive(attrs.h24_volume_usd, mint),
            ),
            totalReserveInUsd: parseFiniteNonNegative(
              lookupRecordCaseInsensitive(attrs.total_reserve_in_usd, mint),
            ),
            cacheHit: false,
          };
          points[mint] = point;
          summaryParts.push(`${mint.slice(0, 6)}..=$${priceUsd.toFixed(4)}`);
        }

        const receipt = buildDataReceipt({
          endpoint,
          params: { addresses: addressesCsv, ...params },
          payload: response,
          summaryValue:
            summaryParts.length > 0
              ? summaryParts.join(', ')
              : `No token prices resolved for ${uniqueMints.length} mint(s)`,
        });

        return { points, receipt };
      },
    );

    const pointsWithHit: Record<string, SolanaTokenPricePoint> = {};
    for (const [mint, point] of Object.entries(result.points)) {
      pointsWithHit[mint] = { ...point, cacheHit, receiptId: result.receipt.id };
    }

    if (Object.keys(pointsWithHit).length === 0) {
      return {
        status: 'UNAVAILABLE',
        endpoint,
        reason: `CoinGecko returned no USD prices for Solana mint(s): ${addressesCsv}`,
        receipts: [result.receipt],
      };
    }

    return {
      status: 'OK',
      data: pointsWithHit,
      receipts: [result.receipt],
    };
  } catch (err) {
    if (
      err instanceof CoinGeckoConfigError ||
      err instanceof Coingecko.RateLimitError ||
      err instanceof Coingecko.NotFoundError ||
      err instanceof Coingecko.APIError
    ) {
      return createUnavailableMarketData(endpoint, describeCoinGeckoError(err), {
        addresses: addressesCsv,
        ...params,
      });
    }
    throw err;
  }
}

const SOLANA_USDC_ID = 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOLANA_USDT_ID = 'solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const SOLANA_WSOL_ID = 'solana_So11111111111111111111111111111111111111112';

/**
 * Selects the deepest valid exit pool for a token, preferring pools paired with
 * USDC/USDT (or WSOL for non-SOL tokens) so spoofed meme/SOL pools where SOL is
 * merely the quote token do not distort exit depth.
 */
function selectDeepestValidPool(
  mint: string,
  pools: readonly SolanaPoolSnapshot[],
): SolanaPoolSnapshot | null {
  const positivePools = pools.filter((pool) => pool.reserveInUsd > 0 && pool.volume24hUsd > 0);
  if (positivePools.length === 0) {
    return null;
  }

  const targetId = `solana_${mint}`;
  const trustedQuotes = new Set<string>([SOLANA_USDC_ID, SOLANA_USDT_ID]);
  if (targetId !== SOLANA_WSOL_ID) {
    trustedQuotes.add(SOLANA_WSOL_ID);
  }

  const tier1TrustedExit = positivePools.filter((pool) => {
    const counterparty =
      pool.baseTokenId === targetId
        ? pool.quoteTokenId
        : pool.quoteTokenId === targetId
          ? pool.baseTokenId
          : null;
    return counterparty !== null && trustedQuotes.has(counterparty);
  });

  if (tier1TrustedExit.length > 0) {
    return tier1TrustedExit.slice().sort((a, b) => b.reserveInUsd - a.reserveInUsd)[0] ?? null;
  }

  const tier2BaseAsset = positivePools.filter((pool) => pool.baseTokenId === targetId);
  if (tier2BaseAsset.length > 0) {
    return tier2BaseAsset.slice().sort((a, b) => b.reserveInUsd - a.reserveInUsd)[0] ?? null;
  }

  // Fallback to CoinGecko's default h24_volume_usd_liquidity_desc ranking
  return positivePools[0] ?? null;
}

/**
 * Fetches top Solana DEX pools for a token address using:
 * client.onchain.networks.tokens.pools.get
 */
export async function fetchSolanaTokenTopPools(
  mint: string,
  limit = 10,
): Promise<MarketDataAvailability<SolanaTokenPoolsSummary>> {
  const cleanMint = mint.trim();
  const endpoint = 'onchain.networks.tokens.pools.get';

  if (!cleanMint) {
    return createUnavailableMarketData(endpoint, 'Empty Solana mint address.');
  }

  const params: Coingecko.Onchain.Networks.Tokens.PoolGetParams = {
    network: 'solana',
    include: 'base_token,quote_token,dex',
    sort: 'h24_volume_usd_liquidity_desc',
    page: 1,
  };

  const cacheKey = `pools:solana:${cleanMint}:${limit}`;

  try {
    const client = getCoinGeckoClient();
    const { result, cacheHit } = await withCoinGeckoCache(
      cacheKey,
      PRICE_AND_POOL_TTL_MS,
      async () => {
        const response = await client.onchain.networks.tokens.pools.get(cleanMint, params);

        const pools: SolanaPoolSnapshot[] = response.data.slice(0, limit).map((item) => {
          const attrs = item.attributes;
          const reserveInUsd = parseFiniteNonNegative(attrs.reserve_in_usd) ?? 0;
          const volume24hUsd = parseFiniteNonNegative(attrs.volume_usd?.h24) ?? 0;

          return {
            poolAddress: attrs.address,
            name: attrs.name,
            dexId: item.relationships?.dex?.data?.id ?? 'unknown',
            reserveInUsd,
            volume24hUsd,
            tokenPriceUsd: parseFinitePositive(attrs.token_price_usd),
            baseTokenId: item.relationships?.base_token?.data?.id ?? null,
            quoteTokenId: item.relationships?.quote_token?.data?.id ?? null,
            poolCreatedAt: attrs.pool_created_at,
          };
        });

        const deepestValidPool = selectDeepestValidPool(cleanMint, pools);

        const summaryValue = deepestValidPool
          ? `Top pool ${deepestValidPool.name} (${deepestValidPool.dexId}): reserve=$${deepestValidPool.reserveInUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}, vol24h=$${deepestValidPool.volume24hUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
          : `No liquid pools found for ${cleanMint}`;

        const receipt = buildDataReceipt({
          endpoint,
          params: { tokenAddress: cleanMint, ...params },
          payload: response,
          summaryValue,
        });

        return {
          summary: {
            mint: cleanMint,
            pools,
            deepestValidPool,
            cacheHit: false,
          } satisfies SolanaTokenPoolsSummary,
          receipt,
        };
      },
    );

    return {
      status: 'OK',
      data: { ...result.summary, cacheHit, receiptId: result.receipt.id },
      receipts: [result.receipt],
    };
  } catch (err) {
    if (
      err instanceof CoinGeckoConfigError ||
      err instanceof Coingecko.RateLimitError ||
      err instanceof Coingecko.NotFoundError ||
      err instanceof Coingecko.APIError
    ) {
      return createUnavailableMarketData(endpoint, describeCoinGeckoError(err), {
        tokenAddress: cleanMint,
        ...params,
      });
    }
    throw err;
  }
}

/**
 * Fetches Solana token security metadata and valuation attributes using:
 * - client.onchain.networks.tokens.info.get
 * - client.onchain.networks.tokens.getAddress
 */
export async function fetchSolanaTokenInfo(
  mint: string,
): Promise<MarketDataAvailability<SolanaTokenSecurityInfo>> {
  const cleanMint = mint.trim();
  const infoEndpoint = 'onchain.networks.tokens.info.get';
  const dataEndpoint = 'onchain.networks.tokens.getAddress';

  if (!cleanMint) {
    return createUnavailableMarketData(infoEndpoint, 'Empty Solana mint address.');
  }

  const cacheKey = `token-info:solana:${cleanMint}`;

  try {
    const client = getCoinGeckoClient();
    const { result, cacheHit } = await withCoinGeckoCache(
      cacheKey,
      INFO_AND_OHLCV_TTL_MS,
      async () => {
        const receipts: DataReceipt[] = [];
        let infoResponse: Coingecko.Onchain.Networks.Tokens.InfoGetResponse | null = null;
        let dataResponse: Coingecko.Onchain.Networks.Tokens.TokenGetAddressResponse | null = null;
        let infoError: string | null = null;
        let dataError: string | null = null;

        const [infoRes, dataRes] = await Promise.allSettled([
          client.onchain.networks.tokens.info.get(cleanMint, { network: 'solana' }),
          client.onchain.networks.tokens.getAddress(cleanMint, { network: 'solana' }),
        ]);

        if (infoRes.status === 'fulfilled') {
          infoResponse = infoRes.value;
          const attrs = infoResponse.data.attributes;
          receipts.push(
            buildDataReceipt({
              endpoint: infoEndpoint,
              params: { address: cleanMint, network: 'solana' },
              payload: infoResponse,
              summaryValue: `${attrs.symbol}: gt_score=${String(attrs.gt_score)}, verified=${String(attrs.gt_verified)}`,
            }),
          );
        } else {
          const err = infoRes.reason;
          if (
            err instanceof Coingecko.NotFoundError ||
            err instanceof Coingecko.RateLimitError ||
            err instanceof Coingecko.APIError
          ) {
            infoError = describeCoinGeckoError(err);
          } else {
            throw err;
          }
        }

        if (dataRes.status === 'fulfilled') {
          dataResponse = dataRes.value;
          const attrs = dataResponse.data.attributes;
          receipts.push(
            buildDataReceipt({
              endpoint: dataEndpoint,
              params: { address: cleanMint, network: 'solana' },
              payload: dataResponse,
              summaryValue: `${attrs.symbol}: price=$${attrs.price_usd ?? 'null'}, fdv=$${attrs.fdv_usd ?? 'null'}, mcap=$${attrs.market_cap_usd ?? 'null'}`,
            }),
          );
        } else {
          const err = dataRes.reason;
          if (
            err instanceof Coingecko.NotFoundError ||
            err instanceof Coingecko.RateLimitError ||
            err instanceof Coingecko.APIError
          ) {
            dataError = describeCoinGeckoError(err);
          } else {
            throw err;
          }
        }

        if (!infoResponse && !dataResponse) {
          return {
            unavailableReason: [infoError, dataError].filter(Boolean).join(' | ') || 'Token not found',
            receipts,
            info: null,
          };
        }

        const infoAttrs = infoResponse?.data.attributes;
        const dataAttrs = dataResponse?.data.attributes;
        const infoReceipt = receipts.find((r) => r.endpoint === infoEndpoint) ?? null;
        const top10Raw = infoAttrs?.holders?.distribution_percentage?.['top_10'];

        const info: SolanaTokenSecurityInfo = {
          mint: cleanMint,
          name: dataAttrs?.name ?? infoAttrs?.name ?? null,
          symbol: dataAttrs?.symbol ?? infoAttrs?.symbol ?? null,
          decimals: dataAttrs?.decimals ?? infoAttrs?.decimals ?? null,
          coingeckoCoinId: dataAttrs?.coingecko_coin_id ?? infoAttrs?.coingecko_coin_id ?? null,
          gtScore: infoAttrs ? infoAttrs.gt_score : null,
          gtVerified: infoAttrs ? infoAttrs.gt_verified : null,
          isHoneypot: infoAttrs ? infoAttrs.is_honeypot : null,
          mintAuthority: infoAttrs ? infoAttrs.mint_authority : null,
          mintAuthorityActive: parseMintAuthorityActive(infoAttrs?.mint_authority),
          freezeAuthority: infoAttrs ? infoAttrs.freeze_authority : null,
          top10HolderPercent: parseFiniteNonNegative(top10Raw),
          fdvUsd: parseFinitePositive(dataAttrs?.fdv_usd),
          marketCapUsd: parseFinitePositive(dataAttrs?.market_cap_usd),
          priceUsd: parseFinitePositive(dataAttrs?.price_usd),
          totalReserveInUsd: parseFiniteNonNegative(dataAttrs?.total_reserve_in_usd),
          volume24hUsd: parseFiniteNonNegative(dataAttrs?.volume_usd?.h24),
          cacheHit: false,
          tokenInfoReceiptId: infoReceipt?.id ?? receipts[0]?.id ?? null,
        };

        return {
          unavailableReason: null,
          receipts,
          info,
        };
      },
    );

    if (!result.info) {
      return createUnavailableMarketData(
        infoEndpoint,
        result.unavailableReason ?? 'Token info unavailable',
        { address: cleanMint, network: 'solana' },
      );
    }

    return {
      status: 'OK',
      data: { ...result.info, cacheHit },
      receipts: result.receipts,
    };
  } catch (err) {
    if (
      err instanceof CoinGeckoConfigError ||
      err instanceof Coingecko.RateLimitError ||
      err instanceof Coingecko.NotFoundError ||
      err instanceof Coingecko.APIError
    ) {
      return createUnavailableMarketData(infoEndpoint, describeCoinGeckoError(err), {
        address: cleanMint,
        network: 'solana',
      });
    }
    throw err;
  }
}

/**
 * Fetches Solana pool OHLCV candles and computes 7-day realized volatility using:
 * client.onchain.networks.pools.ohlcv.getTimeframe
 */
export async function fetchSolanaPoolOhlcvVolatility(
  poolAddress: string,
  timeframe: 'day' | 'hour' = 'day',
): Promise<MarketDataAvailability<PoolOhlcvVolatility>> {
  const cleanPool = poolAddress.trim();
  const endpoint = 'onchain.networks.pools.ohlcv.getTimeframe';

  if (!cleanPool) {
    return createUnavailableMarketData(endpoint, 'Empty Solana pool address.');
  }

  const limit = timeframe === 'day' ? 8 : 168;
  const params: Coingecko.Onchain.Networks.Pools.OhlcvGetTimeframeParams = {
    network: 'solana',
    pool_address: cleanPool,
    currency: 'usd',
    limit,
  };

  const cacheKey = `ohlcv:solana:${cleanPool}:${timeframe}:${limit}`;

  try {
    const client = getCoinGeckoClient();
    const { result, cacheHit } = await withCoinGeckoCache(
      cacheKey,
      INFO_AND_OHLCV_TTL_MS,
      async () => {
        const response = await client.onchain.networks.pools.ohlcv.getTimeframe(timeframe, params);
        const rawCandles = response.data.attributes.ohlcv_list ?? [];

        const validCandles = rawCandles
          .filter(
            (candle) =>
              Array.isArray(candle) &&
              candle.length >= 5 &&
              typeof candle[0] === 'number' &&
              typeof candle[4] === 'number' &&
              Number.isFinite(candle[4]) &&
              candle[4] > 0,
          )
          .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));

        const latestCandle = validCandles[validCandles.length - 1];
        const latestCloseUsd = latestCandle ? (latestCandle[4] ?? null) : null;

        let realizedVolatility7dPct: number | null = null;
        let annualizedVolatilityPct: number | null = null;

        if (validCandles.length >= 3) {
          const logReturns: number[] = [];
          for (let i = 1; i < validCandles.length; i++) {
            const prevClose = validCandles[i - 1]?.[4];
            const currClose = validCandles[i]?.[4];
            if (prevClose && currClose && prevClose > 0 && currClose > 0) {
              logReturns.push(Math.log(currClose / prevClose));
            }
          }

          if (logReturns.length >= 2) {
            const mean = logReturns.reduce((acc, val) => acc + val, 0) / logReturns.length;
            const variance =
              logReturns.reduce((acc, val) => acc + (val - mean) ** 2, 0) /
              (logReturns.length - 1);
            const periodStdDev = Math.sqrt(Math.max(0, variance));
            const periodsPer7Days = timeframe === 'day' ? 7 : 168;
            const periodsPerYear = timeframe === 'day' ? 365 : 24 * 365;

            realizedVolatility7dPct = periodStdDev * Math.sqrt(periodsPer7Days) * 100;
            annualizedVolatilityPct = periodStdDev * Math.sqrt(periodsPerYear) * 100;
          }
        }

        let medianDailyVolume7dUsd: number | null = null;
        if (validCandles.length > 0) {
          if (timeframe === 'day') {
            const dailyVolumes = validCandles
              .slice(-7)
              .map((candle) => candle[5])
              .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
            medianDailyVolume7dUsd = computeMedian(dailyVolumes);
          } else {
            const dailyTotals: number[] = [];
            for (let i = 0; i < validCandles.length; i += 24) {
              const bucket = validCandles.slice(i, i + 24);
              if (bucket.length === 0) continue;
              const sum = bucket.reduce(
                (acc, c) => acc + (typeof c[5] === 'number' && Number.isFinite(c[5]) ? c[5] : 0),
                0,
              );
              dailyTotals.push(sum);
            }
            medianDailyVolume7dUsd = computeMedian(dailyTotals.slice(-7));
          }
        }

        const summaryValue =
          realizedVolatility7dPct !== null
            ? `${validCandles.length} ${timeframe} candles; 7d realized vol=${realizedVolatility7dPct.toFixed(2)}%${medianDailyVolume7dUsd !== null ? `, 7d median vol=$${medianDailyVolume7dUsd.toFixed(2)}` : ''}`
            : `${validCandles.length} ${timeframe} candles; insufficient data for 7d volatility`;

        const receipt = buildDataReceipt({
          endpoint,
          params: { timeframe, ...params },
          payload: response,
          summaryValue,
        });

        return {
          volatility: {
            poolAddress: cleanPool,
            timeframe,
            candleCount: validCandles.length,
            latestCloseUsd,
            realizedVolatility7dPct,
            annualizedVolatilityPct,
            medianDailyVolume7dUsd,
            cacheHit: false,
            ohlcvReceiptId: receipt.id,
          } satisfies PoolOhlcvVolatility,
          receipt,
        };
      },
    );

    return {
      status: 'OK',
      data: { ...result.volatility, cacheHit, ohlcvReceiptId: result.receipt.id },
      receipts: [result.receipt],
    };
  } catch (err) {
    if (
      err instanceof CoinGeckoConfigError ||
      err instanceof Coingecko.RateLimitError ||
      err instanceof Coingecko.NotFoundError ||
      err instanceof Coingecko.APIError
    ) {
      return createUnavailableMarketData(endpoint, describeCoinGeckoError(err), {
        timeframe,
        ...params,
      });
    }
    throw err;
  }
}

function isCriticalCoinGeckoUnavailable(reason: string): boolean {
  const lower = reason.toLowerCase();
  return (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('429') ||
    lower.includes('missing coingecko_') ||
    lower.includes('authentication failed') ||
    lower.includes('permission denied') ||
    lower.includes('rate limit') ||
    lower.includes('expired')
  );
}

/**
 * Fetches prices, deepest Solana DEX pools, token info, and 7d pool OHLCV volatility
 * for a list of Solana token mints, preserving all SHA-256 DataReceipts.
 */
export async function fetchSolanaMarketSnapshot(
  mints: readonly string[],
  options?: { stablecoinMints?: ReadonlySet<string>; includeOhlcv?: boolean },
): Promise<MarketDataAvailability<Record<string, SolanaAssetMarketSnapshot>>> {
  const uniqueMints = Array.from(new Set(mints.map((m) => m.trim()).filter((m) => m.length > 0)));
  if (uniqueMints.length === 0) {
    return createUnavailableMarketData('fetchSolanaMarketSnapshot', 'No Solana mints provided.');
  }

  const priceResult = await fetchSolanaTokenPrices(uniqueMints);
  const allReceipts: DataReceipt[] = [...priceResult.receipts];

  if (priceResult.status !== 'OK') {
    return {
      status: 'UNAVAILABLE',
      endpoint: priceResult.endpoint,
      reason: priceResult.reason,
      receipts: allReceipts,
    };
  }

  const snapshots: Record<string, SolanaAssetMarketSnapshot> = {};
  const includeOhlcv = options?.includeOhlcv ?? true;
  const stablecoinSet = options?.stablecoinMints ?? new Set<string>();

  for (const mint of uniqueMints) {
    const price = priceResult.data[mint] ?? null;

    if (stablecoinSet.has(mint)) {
      const infoRes = await fetchSolanaTokenInfo(mint);
      if (infoRes.status !== 'OK' && isCriticalCoinGeckoUnavailable(infoRes.reason)) {
        return {
          status: 'UNAVAILABLE',
          endpoint: infoRes.endpoint,
          reason: infoRes.reason,
          receipts: [...allReceipts, ...infoRes.receipts],
        };
      }
      const tokenInfo = infoRes.status === 'OK' ? infoRes.data : null;
      if (infoRes.status === 'OK') {
        allReceipts.push(...infoRes.receipts);
      }
      snapshots[mint] = {
        mint,
        price,
        pools: null,
        tokenInfo,
        ohlcvVolatility: null,
        spotPriceReceiptId: priceResult.receipts[0]?.id ?? null,
        poolReceiptId: null,
        tokenInfoReceiptId: tokenInfo?.tokenInfoReceiptId ?? null,
        ohlcvReceiptId: null,
      };
      continue;
    }

    const [poolsRes, infoRes] = await Promise.all([
      fetchSolanaTokenTopPools(mint),
      fetchSolanaTokenInfo(mint),
    ]);

    allReceipts.push(...poolsRes.receipts, ...infoRes.receipts);

    if (poolsRes.status !== 'OK' && isCriticalCoinGeckoUnavailable(poolsRes.reason)) {
      return {
        status: 'UNAVAILABLE',
        endpoint: poolsRes.endpoint,
        reason: poolsRes.reason,
        receipts: allReceipts,
      };
    }
    if (infoRes.status !== 'OK' && isCriticalCoinGeckoUnavailable(infoRes.reason)) {
      return {
        status: 'UNAVAILABLE',
        endpoint: infoRes.endpoint,
        reason: infoRes.reason,
        receipts: allReceipts,
      };
    }

    const pools = poolsRes.status === 'OK' ? poolsRes.data : null;
    const tokenInfo = infoRes.status === 'OK' ? infoRes.data : null;
    let ohlcvVolatility: PoolOhlcvVolatility | null = null;
    let ohlcvReceiptId: string | null = null;

    if (includeOhlcv && pools?.deepestValidPool?.poolAddress) {
      const ohlcvRes = await fetchSolanaPoolOhlcvVolatility(
        pools.deepestValidPool.poolAddress,
        'day',
      );
      allReceipts.push(...ohlcvRes.receipts);
      if (ohlcvRes.status !== 'OK' && isCriticalCoinGeckoUnavailable(ohlcvRes.reason)) {
        return {
          status: 'UNAVAILABLE',
          endpoint: ohlcvRes.endpoint,
          reason: ohlcvRes.reason,
          receipts: allReceipts,
        };
      }
      if (ohlcvRes.status === 'OK') {
        ohlcvVolatility = ohlcvRes.data;
        ohlcvReceiptId = ohlcvRes.receipts[0]?.id ?? null;
      }
    }

    snapshots[mint] = {
      mint,
      price,
      pools,
      tokenInfo,
      ohlcvVolatility,
      spotPriceReceiptId: priceResult.receipts[0]?.id ?? null,
      poolReceiptId: poolsRes.status === 'OK' ? (poolsRes.receipts[0]?.id ?? null) : null,
      tokenInfoReceiptId: tokenInfo?.tokenInfoReceiptId ?? null,
      ohlcvReceiptId,
    };
  }

  return {
    status: 'OK',
    data: snapshots,
    receipts: allReceipts,
  };
}
