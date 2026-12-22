import { getHtxFuturesClient, getPublicClient } from './clients.js';
import { buildDepthSnapshot } from './depth.js';
import {
  ALL_EXCHANGES,
  ALL_INTERVALS,
  type BookLevel,
  type CandleBar,
  type CandleInterval,
  type ComparisonSummary,
  type DepthSnapshot,
  type ExchangeId,
  type HyperliquidFundingEntry,
  type NormalizedOrderBook,
} from './types.js';

const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

function parseTupleLevels(
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
): BookLevel[] {
  const levels: BookLevel[] = [];
  for (const row of rows) {
    const price = Number(row[0]);
    const size = Number(row[1]);
    if (Number.isFinite(price) && Number.isFinite(size) && price > 0 && size > 0) {
      levels.push({ price, size });
    }
  }
  return levels;
}

function makeBar(
  timestampMs: number,
  open: number | string,
  high: number | string,
  low: number | string,
  close: number | string,
  volume: number | string,
): CandleBar {
  return {
    timestamp: timestampMs,
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}

function normaliseBars(bars: CandleBar[], limit: number): CandleBar[] {
  const byTs = new Map<number, CandleBar>();
  for (const bar of bars) {
    if (Number.isFinite(bar.timestamp) && Number.isFinite(bar.close)) {
      byTs.set(bar.timestamp, bar);
    }
  }
  return [...byTs.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-limit);
}

export function normaliseBaseAsset(raw: string | null | undefined, fallback = 'BTC'): string {
  const cleaned = (raw ?? fallback)
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '')
    .replace(/[^A-Z0-9]/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

export function isExchangeId(value: string): value is ExchangeId {
  return (ALL_EXCHANGES as readonly string[]).includes(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return (ALL_INTERVALS as readonly string[]).includes(value);
}

export async function fetchExchangeCandles(
  exchange: ExchangeId,
  rawSymbol: string,
  interval: CandleInterval = '15m',
  limit = 120,
  testnet = false,
): Promise<CandleBar[]> {
  const base = normaliseBaseAsset(rawSymbol);
  const safeLimit = Math.max(10, Math.min(limit, 300));

  switch (exchange) {
    case 'hyperliquid': {
      const client = getPublicClient('hyperliquid', testnet);
      const endTime = Date.now();
      const startTime = endTime - INTERVAL_MS[interval] * (safeLimit + 2);
      const rows = await client.getCandles({
        coin: base,
        interval,
        startTime,
        endTime,
      });
      return normaliseBars(
        rows.map((c) => makeBar(c.t, c.o, c.h, c.l, c.c, c.v)),
        safeLimit,
      );
    }

    case 'binance': {
      const client = getPublicClient('binance');
      const rows = await client.getKlines({
        symbol: `${base}USDT`,
        interval,
        limit: safeLimit,
      });
      return normaliseBars(
        rows.map((k) => makeBar(k[0], k[1], k[2], k[3], k[4], k[5])),
        safeLimit,
      );
    }

    case 'bybit': {
      const client = getPublicClient('bybit');
      const intervalMap: Record<CandleInterval, '1' | '5' | '15' | '60' | '240' | 'D'> = {
        '1m': '1',
        '5m': '5',
        '15m': '15',
        '1h': '60',
        '4h': '240',
        '1d': 'D',
      };
      const res = await client.getKline({
        category: 'spot',
        symbol: `${base}USDT`,
        interval: intervalMap[interval],
        limit: safeLimit,
      });
      return normaliseBars(
        res.result.list.map((k) => makeBar(Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
        safeLimit,
      );
    }

    case 'okx': {
      const client = getPublicClient('okx');
      const barMap: Record<CandleInterval, string> = {
        '1m': '1m',
        '5m': '5m',
        '15m': '15m',
        '1h': '1H',
        '4h': '4H',
        '1d': '1D',
      };
      const rows = await client.getCandles({
        instId: `${base}-USDT`,
        bar: barMap[interval],
        limit: String(safeLimit),
      });
      return normaliseBars(
        rows.map((k) => makeBar(Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
        safeLimit,
      );
    }

    case 'bitget': {
      const client = getPublicClient('bitget');
      const granMap: Record<CandleInterval, '1min' | '5min' | '15min' | '1h' | '4h' | '1day'> = {
        '1m': '1min',
        '5m': '5min',
        '15m': '15min',
        '1h': '1h',
        '4h': '4h',
        '1d': '1day',
      };
      const res = await client.getSpotCandles({
        symbol: `${base}USDT`,
        granularity: granMap[interval],
        limit: String(safeLimit),
      });
      return normaliseBars(
        res.data.map((k) => makeBar(Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
        safeLimit,
      );
    }

    case 'kucoin': {
      const client = getPublicClient('kucoin');
      const typeMap: Record<CandleInterval, '1min' | '5min' | '15min' | '1hour' | '4hour' | '1day'> = {
        '1m': '1min',
        '5m': '5min',
        '15m': '15min',
        '1h': '1hour',
        '4h': '4hour',
        '1d': '1day',
      };
      const endAt = Math.floor(Date.now() / 1000);
      const startAt = endAt - Math.floor((INTERVAL_MS[interval] / 1000) * (safeLimit + 2));
      const res = await client.getKlines({
        symbol: `${base}-USDT`,
        type: typeMap[interval],
        startAt,
        endAt,
      });
      return normaliseBars(
        res.data.map((k) => makeBar(Number(k[0]) * 1000, k[1], k[3], k[4], k[2], k[5])),
        safeLimit,
      );
    }

    case 'gate': {
      const client = getPublicClient('gate');
      const rows = await client.getSpotCandles({
        currency_pair: `${base}_USDT`,
        interval,
        limit: safeLimit,
      });
      return normaliseBars(
        rows.map((k) => makeBar(Number(k[0]) * 1000, k[5], k[3], k[4], k[2], k[6])),
        safeLimit,
      );
    }

    case 'coinbase': {
      const client = getPublicClient('coinbase');
      const granMap: Record<
        CandleInterval,
        'ONE_MINUTE' | 'FIVE_MINUTE' | 'FIFTEEN_MINUTE' | 'ONE_HOUR' | 'SIX_HOUR' | 'ONE_DAY'
      > = {
        '1m': 'ONE_MINUTE',
        '5m': 'FIVE_MINUTE',
        '15m': 'FIFTEEN_MINUTE',
        '1h': 'ONE_HOUR',
        '4h': 'SIX_HOUR',
        '1d': 'ONE_DAY',
      };
      const stepSec = interval === '4h' ? 21_600 : INTERVAL_MS[interval] / 1000;
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - Math.floor(stepSec * (safeLimit + 2));
      const res = await client.getPublicProductCandles({
        product_id: `${base}-USD`,
        start: String(startSec),
        end: String(endSec),
        granularity: granMap[interval],
        limit: safeLimit,
      });
      return normaliseBars(
        res.candles.map((c) => makeBar(Number(c.start) * 1000, c.open, c.high, c.low, c.close, c.volume)),
        safeLimit,
      );
    }

    case 'kraken': {
      const client = getPublicClient('kraken');
      const krakenBase = base === 'BTC' ? 'XBT' : base;
      const intervalMap: Record<CandleInterval, 1 | 5 | 15 | 60 | 240 | 1440> = {
        '1m': 1,
        '5m': 5,
        '15m': 15,
        '1h': 60,
        '4h': 240,
        '1d': 1440,
      };
      const since =
        Math.floor(Date.now() / 1000) - Math.floor((INTERVAL_MS[interval] / 1000) * (safeLimit + 2));
      const res = await client.getCandles({
        pair: `${krakenBase}USD`,
        interval: intervalMap[interval],
        since,
      });
      const pairKey = Object.keys(res.result).find((k) => k !== 'last');
      if (!pairKey) return [];
      const raw = res.result[pairKey];
      if (!Array.isArray(raw)) return [];
      return normaliseBars(
        raw.map((k) => makeBar(Number(k[0]) * 1000, k[1], k[2], k[3], k[4], k[6])),
        safeLimit,
      );
    }

    case 'htx': {
      const client = getHtxFuturesClient();
      const periodMap: Record<CandleInterval, '1min' | '5min' | '15min' | '60min' | '4hour' | '1day'> = {
        '1m': '1min',
        '5m': '5min',
        '15m': '15min',
        '1h': '60min',
        '4h': '4hour',
        '1d': '1day',
      };
      const res = await client.getLinearSwapKlines({
        contract_code: `${base}-USDT`,
        period: periodMap[interval],
        size: safeLimit,
      });
      return normaliseBars(
        res.data.map((k) => makeBar(k.id * 1000, k.open, k.high, k.low, k.close, k.amount)),
        safeLimit,
      );
    }
  }
}

export async function fetchExchangeOrderBook(
  exchange: ExchangeId,
  rawSymbol: string,
  depth = 50,
  testnet = false,
): Promise<NormalizedOrderBook> {
  const base = normaliseBaseAsset(rawSymbol);
  const started = performance.now();

  switch (exchange) {
    case 'hyperliquid': {
      const client = getPublicClient('hyperliquid', testnet);
      const book = await client.getOrderBook({ coin: base });
      if (!book || !book.levels) {
        throw new Error(`No order book returned for ${base} on Hyperliquid`);
      }
      const [rawBids, rawAsks] = book.levels;
      return {
        exchange,
        market: `${base}-PERP`,
        symbol: base,
        bids: rawBids.map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        asks: rawAsks.map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'binance': {
      const client = getPublicClient('binance');
      const market = `${base}USDT`;
      const book = await client.getOrderBook({
        symbol: market,
        limit: Math.min(depth, 500),
      });
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(book.bids),
        asks: parseTupleLevels(book.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'bybit': {
      const client = getPublicClient('bybit');
      const market = `${base}USDT`;
      const res = await client.getOrderbook({
        category: 'spot',
        symbol: market,
        limit: Math.min(depth, 200),
      });
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(res.result.b),
        asks: parseTupleLevels(res.result.a),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'okx': {
      const client = getPublicClient('okx');
      const market = `${base}-USDT`;
      const books = await client.getOrderBook({
        instId: market,
        sz: String(Math.min(depth, 400)),
      });
      const first = books[0];
      if (!first) {
        throw new Error(`No order book returned for ${market} on OKX`);
      }
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(first.bids),
        asks: parseTupleLevels(first.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'bitget': {
      const client = getPublicClient('bitget');
      const market = `${base}USDT`;
      const res = await client.getSpotOrderBookDepth({
        symbol: market,
        type: 'step0',
        limit: String(Math.min(depth, 150)),
      });
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(res.data.bids),
        asks: parseTupleLevels(res.data.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'kucoin': {
      const client = getPublicClient('kucoin');
      const market = `${base}-USDT`;
      const res = await client.getOrderBookLevel100({ symbol: market });
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(res.data.bids),
        asks: parseTupleLevels(res.data.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'gate': {
      const client = getPublicClient('gate');
      const market = `${base}_USDT`;
      const book = await client.getSpotOrderBook({
        currency_pair: market,
        limit: Math.min(depth, 100),
      });
      return {
        exchange,
        market,
        symbol: base,
        bids: parseTupleLevels(book.bids),
        asks: parseTupleLevels(book.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'coinbase': {
      const client = getPublicClient('coinbase');
      const market = `${base}-USD`;
      const res = await client.getPublicProductBook({
        product_id: market,
        limit: Math.min(depth, 200),
      });
      return {
        exchange,
        market,
        symbol: base,
        bids: res.pricebook.bids.map((l) => ({
          price: Number(l.price),
          size: Number(l.size),
        })),
        asks: res.pricebook.asks.map((l) => ({
          price: Number(l.price),
          size: Number(l.size),
        })),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'kraken': {
      const client = getPublicClient('kraken');
      const krakenBase = base === 'BTC' ? 'XBT' : base;
      const market = `${krakenBase}USD`;
      const res = await client.getOrderBook({
        pair: market,
        count: Math.min(depth, 500),
      });
      const pairKey = Object.keys(res.result)[0];
      if (!pairKey) {
        throw new Error(`No order book returned for ${market} on Kraken`);
      }
      const book = res.result[pairKey];
      return {
        exchange,
        market: pairKey,
        symbol: base,
        bids: parseTupleLevels(book.bids),
        asks: parseTupleLevels(book.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }

    case 'htx': {
      const client = getPublicClient('htx');
      const market = `${base.toLowerCase()}usdt`;
      const res = await client.getMarketDepth({
        symbol: market,
        type: 'step0',
        depth: 20,
      });
      return {
        exchange,
        market: market.toUpperCase(),
        symbol: base,
        bids: parseTupleLevels(res.tick.bids),
        asks: parseTupleLevels(res.tick.asks),
        latencyMs: Math.round(performance.now() - started),
        timestampMs: Date.now(),
      };
    }
  }
}

export async function fetchAllExchangeDepths(
  rawSymbol: string,
  exchanges: readonly ExchangeId[] = ALL_EXCHANGES,
  depth = 50,
  testnet = false,
): Promise<ComparisonSummary> {
  const symbol = normaliseBaseAsset(rawSymbol);

  const snapshots = await Promise.all(
    exchanges.map(async (exchange): Promise<DepthSnapshot> => {
      const started = performance.now();
      try {
        const book = await fetchExchangeOrderBook(exchange, symbol, depth, testnet);
        return buildDepthSnapshot(book, 25);
      } catch (err) {
        return {
          exchange,
          market: symbol,
          symbol,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
          latencyMs: Math.round(performance.now() - started),
          timestampMs: Date.now(),
          bidCurve: [],
          askCurve: [],
        };
      }
    }),
  );

  return {
    symbol,
    timestampMs: Date.now(),
    exchanges: snapshots,
  };
}

export async function fetchHyperliquidFundingSnapshot(
  testnet = false,
): Promise<HyperliquidFundingEntry[]> {
  const client = getPublicClient('hyperliquid', testnet);
  const [meta, ctxs] = await client.getPerpAssetContexts();
  const entries: HyperliquidFundingEntry[] = [];
  for (let i = 0; i < meta.universe.length && i < ctxs.length; i += 1) {
    const asset = meta.universe[i];
    const ctx = ctxs[i];
    if (!asset || !ctx) continue;
    const fundingRateHourly = Number(ctx.funding);
    const markPx = Number(ctx.markPx);
    const midPx = ctx.midPx ? Number(ctx.midPx) : null;
    const openInterest = Number(ctx.openInterest);
    const dayNtlVlm = Number(ctx.dayNtlVlm);
    if (!Number.isFinite(fundingRateHourly) || !Number.isFinite(markPx) || markPx <= 0) continue;
    entries.push({
      coin: asset.name,
      fundingRateHourly,
      markPx,
      midPx: midPx !== null && Number.isFinite(midPx) ? midPx : null,
      openInterest: Number.isFinite(openInterest) ? openInterest : 0,
      dayNtlVlm: Number.isFinite(dayNtlVlm) ? dayNtlVlm : 0,
    });
  }
  return entries;
}
