import type {
  BookLevel,
  CandleBar,
  ComparisonSummary,
  DepthSnapshot,
  ExchangeId,
  HyperliquidFundingEntry,
  NormalizedOrderBook,
} from './types.js';

export interface OrderBookImbalance {
  exchange: ExchangeId;
  symbol: string;
  levelsAnalysed: number;
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  weightedMidPrice: number | null;
  spread: number | null;
  spreadBps: number | null;
  bidVolume: number;
  askVolume: number;
  bidNotional: number;
  askNotional: number;
  imbalanceRatio: number;
  notionalImbalanceRatio: number;
}

export interface ExchangeSpreadMetric {
  exchange: ExchangeId;
  market: string;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  spread: number;
  spreadBps: number;
  deviationFromMedianBps: number;
  latencyMs: number;
}

export interface CrossExchangeSpreadSummary {
  symbol: string;
  timestampMs: number;
  okCount: number;
  errorCount: number;
  medianMidPrice: number | null;
  bestBid: { exchange: ExchangeId; price: number } | null;
  bestAsk: { exchange: ExchangeId; price: number } | null;
  crossSpread: number | null;
  crossSpreadBps: number | null;
  tightestSpread: { exchange: ExchangeId; spreadBps: number } | null;
  widestSpread: { exchange: ExchangeId; spreadBps: number } | null;
  metrics: ExchangeSpreadMetric[];
}

export interface CandleSummary {
  count: number;
  open: number | null;
  close: number | null;
  high: number | null;
  low: number | null;
  changePct: number | null;
  rangePct: number | null;
  totalVolume: number;
  vwap: number | null;
  upBars: number;
  downBars: number;
  flatBars: number;
}

export interface HyperliquidFundingMetric {
  coin: string;
  fundingRateHourly: number;
  fundingRateAnnualisedPct: number;
  markPx: number;
  midPx: number | null;
  openInterest: number;
  openInterestNotional: number;
  dayNtlVlm: number;
}

export interface HyperliquidFundingRanking {
  totalMarkets: number;
  averageAnnualisedPct: number;
  medianAnnualisedPct: number;
  highestPositive: HyperliquidFundingMetric[];
  mostNegative: HyperliquidFundingMetric[];
  byOpenInterest: HyperliquidFundingMetric[];
}

export type EChartsOptionObject = Record<string, unknown>;

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

function cleanLevels(levels: readonly BookLevel[], ascending: boolean, limit: number): BookLevel[] {
  return [...levels]
    .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.price > 0 && l.size > 0)
    .sort((a, b) => (ascending ? a.price - b.price : b.price - a.price))
    .slice(0, Math.max(1, limit));
}

/**
 * Computes top-N order book imbalance, micro-price (weighted mid), and spread metrics.
 * Pure, deterministic, and zero-network.
 */
export function computeOrderBookImbalance(
  book: Pick<NormalizedOrderBook, 'exchange' | 'symbol' | 'bids' | 'asks'>,
  levels = 10,
): OrderBookImbalance {
  const topN = Math.max(1, Math.floor(levels));
  const bids = cleanLevels(book.bids, false, topN);
  const asks = cleanLevels(book.asks, true, topN);

  const bidVolume = bids.reduce((sum, l) => sum + l.size, 0);
  const askVolume = asks.reduce((sum, l) => sum + l.size, 0);
  const bidNotional = bids.reduce((sum, l) => sum + l.price * l.size, 0);
  const askNotional = asks.reduce((sum, l) => sum + l.price * l.size, 0);

  const totalVolume = bidVolume + askVolume;
  const totalNotional = bidNotional + askNotional;

  const topBid = bids[0];
  const topAsk = asks[0];
  const bestBid = topBid ? topBid.price : null;
  const bestAsk = topAsk ? topAsk.price : null;
  const midPrice = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  const spreadBps =
    spread !== null && midPrice !== null && midPrice > 0
      ? round((spread / midPrice) * 10_000, 3)
      : null;

  const weightedMidPrice =
    topBid && topAsk && topBid.size + topAsk.size > 0
      ? (topBid.price * topAsk.size + topAsk.price * topBid.size) / (topBid.size + topAsk.size)
      : midPrice;

  return {
    exchange: book.exchange,
    symbol: book.symbol,
    levelsAnalysed: Math.max(bids.length, asks.length),
    bestBid,
    bestAsk,
    midPrice: midPrice !== null ? round(midPrice, 6) : null,
    weightedMidPrice: weightedMidPrice !== null ? round(weightedMidPrice, 6) : null,
    spread: spread !== null ? round(spread, 6) : null,
    spreadBps,
    bidVolume: round(bidVolume, 6),
    askVolume: round(askVolume, 6),
    bidNotional: round(bidNotional, 2),
    askNotional: round(askNotional, 2),
    imbalanceRatio: totalVolume > 0 ? round((bidVolume - askVolume) / totalVolume, 4) : 0,
    notionalImbalanceRatio:
      totalNotional > 0 ? round((bidNotional - askNotional) / totalNotional, 4) : 0,
  };
}

/**
 * Summarises cross-exchange spreads, median mid price, best venue quotes, and per-exchange
 * basis-point deviations across all healthy exchanges in a ComparisonSummary.
 */
export function summariseCrossExchangeSpread(
  comparison: ComparisonSummary,
): CrossExchangeSpreadSummary {
  const valid = comparison.exchanges.filter(
    (e): e is DepthSnapshot & { bestBid: number; bestAsk: number; midPrice: number; spread: number; spreadBps: number } =>
      e.status === 'ok' &&
      typeof e.bestBid === 'number' &&
      typeof e.bestAsk === 'number' &&
      typeof e.midPrice === 'number' &&
      typeof e.spread === 'number' &&
      typeof e.spreadBps === 'number' &&
      Number.isFinite(e.midPrice) &&
      e.midPrice > 0,
  );

  const medMid = median(valid.map((e) => e.midPrice));

  const metrics: ExchangeSpreadMetric[] = valid
    .map((e) => ({
      exchange: e.exchange,
      market: e.market,
      bestBid: e.bestBid,
      bestAsk: e.bestAsk,
      midPrice: round(e.midPrice, 6),
      spread: round(e.spread, 6),
      spreadBps: round(e.spreadBps, 3),
      deviationFromMedianBps:
        medMid && medMid > 0 ? round(((e.midPrice - medMid) / medMid) * 10_000, 3) : 0,
      latencyMs: e.latencyMs,
    }))
    .sort((a, b) => a.spreadBps - b.spreadBps);

  if (metrics.length === 0) {
    return {
      symbol: comparison.symbol,
      timestampMs: comparison.timestampMs,
      okCount: 0,
      errorCount: comparison.exchanges.length,
      medianMidPrice: null,
      bestBid: null,
      bestAsk: null,
      crossSpread: null,
      crossSpreadBps: null,
      tightestSpread: null,
      widestSpread: null,
      metrics: [],
    };
  }

  let topBid = metrics[0]!;
  let topAsk = metrics[0]!;
  for (const m of metrics) {
    if (m.bestBid > topBid.bestBid) topBid = m;
    if (m.bestAsk < topAsk.bestAsk) topAsk = m;
  }

  const crossSpread = round(topAsk.bestAsk - topBid.bestBid, 6);
  const refMid = (topBid.bestBid + topAsk.bestAsk) / 2;
  const crossSpreadBps = refMid > 0 ? round((crossSpread / refMid) * 10_000, 3) : 0;

  return {
    symbol: comparison.symbol,
    timestampMs: comparison.timestampMs,
    okCount: metrics.length,
    errorCount: comparison.exchanges.length - metrics.length,
    medianMidPrice: medMid !== null ? round(medMid, 6) : null,
    bestBid: { exchange: topBid.exchange, price: topBid.bestBid },
    bestAsk: { exchange: topAsk.exchange, price: topAsk.bestAsk },
    crossSpread,
    crossSpreadBps,
    tightestSpread: { exchange: metrics[0]!.exchange, spreadBps: metrics[0]!.spreadBps },
    widestSpread: {
      exchange: metrics[metrics.length - 1]!.exchange,
      spreadBps: metrics[metrics.length - 1]!.spreadBps,
    },
    metrics,
  };
}

/**
 * Computes OHLCV summary statistics (change %, range %, VWAP, up/down/flat counts) from candles.
 */
export function summariseCandles(bars: readonly CandleBar[]): CandleSummary {
  const valid = bars
    .filter(
      (b) =>
        Number.isFinite(b.timestamp) &&
        Number.isFinite(b.open) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close) &&
        Number.isFinite(b.volume) &&
        b.volume >= 0,
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length === 0) {
    return {
      count: 0,
      open: null,
      close: null,
      high: null,
      low: null,
      changePct: null,
      rangePct: null,
      totalVolume: 0,
      vwap: null,
      upBars: 0,
      downBars: 0,
      flatBars: 0,
    };
  }

  const open = valid[0]!.open;
  const close = valid[valid.length - 1]!.close;
  let high = valid[0]!.high;
  let low = valid[0]!.low;
  let totalVolume = 0;
  let vwapNumerator = 0;
  let upBars = 0;
  let downBars = 0;
  let flatBars = 0;

  for (const bar of valid) {
    if (bar.high > high) high = bar.high;
    if (bar.low < low) low = bar.low;
    totalVolume += bar.volume;
    const typical = (bar.high + bar.low + bar.close) / 3;
    vwapNumerator += typical * bar.volume;
    if (bar.close > bar.open) upBars += 1;
    else if (bar.close < bar.open) downBars += 1;
    else flatBars += 1;
  }

  const changePct = open > 0 ? round(((close - open) / open) * 100, 4) : null;
  const rangePct = low > 0 ? round(((high - low) / low) * 100, 4) : null;
  const vwap = totalVolume > 0 ? round(vwapNumerator / totalVolume, 6) : null;

  return {
    count: valid.length,
    open,
    close,
    high,
    low,
    changePct,
    rangePct,
    totalVolume: round(totalVolume, 6),
    vwap,
    upBars,
    downBars,
    flatBars,
  };
}

/**
 * Ranks Hyperliquid perpetual markets by annualised funding rate (hourly * 24 * 365 * 100)
 * and open interest notional.
 */
export function rankHyperliquidFundingExtremes(
  entries: readonly HyperliquidFundingEntry[],
  topN = 10,
): HyperliquidFundingRanking {
  const limit = Math.max(1, Math.floor(topN));
  const metrics: HyperliquidFundingMetric[] = entries
    .filter(
      (e) =>
        e.coin.trim().length > 0 &&
        Number.isFinite(e.fundingRateHourly) &&
        Number.isFinite(e.markPx) &&
        e.markPx > 0 &&
        Number.isFinite(e.openInterest) &&
        e.openInterest >= 0,
    )
    .map((e) => ({
      coin: e.coin,
      fundingRateHourly: e.fundingRateHourly,
      fundingRateAnnualisedPct: round(e.fundingRateHourly * 24 * 365 * 100, 3),
      markPx: e.markPx,
      midPx: e.midPx !== null && Number.isFinite(e.midPx) ? e.midPx : null,
      openInterest: round(e.openInterest, 4),
      openInterestNotional: round(e.openInterest * e.markPx, 2),
      dayNtlVlm: Number.isFinite(e.dayNtlVlm) ? round(e.dayNtlVlm, 2) : 0,
    }));

  if (metrics.length === 0) {
    return {
      totalMarkets: 0,
      averageAnnualisedPct: 0,
      medianAnnualisedPct: 0,
      highestPositive: [],
      mostNegative: [],
      byOpenInterest: [],
    };
  }

  const annualisedValues = metrics.map((m) => m.fundingRateAnnualisedPct);
  const averageAnnualisedPct = round(
    annualisedValues.reduce((sum, v) => sum + v, 0) / annualisedValues.length,
    3,
  );
  const medianAnnualisedPct = round(median(annualisedValues) ?? 0, 3);

  const highestPositive = [...metrics]
    .sort((a, b) => b.fundingRateHourly - a.fundingRateHourly)
    .slice(0, limit);
  const mostNegative = [...metrics]
    .sort((a, b) => a.fundingRateHourly - b.fundingRateHourly)
    .slice(0, limit);
  const byOpenInterest = [...metrics]
    .sort((a, b) => b.openInterestNotional - a.openInterestNotional)
    .slice(0, limit);

  return {
    totalMarkets: metrics.length,
    averageAnnualisedPct,
    medianAnnualisedPct,
    highestPositive,
    mostNegative,
    byOpenInterest,
  };
}

/**
 * Builds an Apache ECharts v5 dual-grid candlestick + volume option ready for setOption().
 * Note: Apache ECharts expects each candlestick tuple in [open, close, low, high] order.
 */
export function buildEChartsCandlestickOption(
  bars: readonly CandleBar[],
  title = 'Candlestick & Volume',
): EChartsOptionObject {
  const sorted = [...bars].sort((a, b) => a.timestamp - b.timestamp);
  const labels = sorted.map((b) => new Date(b.timestamp).toISOString());
  const ohlc = sorted.map((b) => [b.open, b.close, b.low, b.high]);
  const volumes = sorted.map((b) => b.volume);

  return {
    title: { text: title, left: 'left' },
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' } },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: [
      { left: '8%', right: '4%', top: '12%', height: '56%' },
      { left: '8%', right: '4%', top: '74%', height: '16%' },
    ],
    xAxis: [
      { type: 'category', data: labels, boundaryGap: true, axisLine: { onZero: false } },
      { type: 'category', gridIndex: 1, data: labels, boundaryGap: true, axisLabel: { show: false } },
    ],
    yAxis: [
      { scale: true, splitArea: { show: false } },
      { scale: true, gridIndex: 1, splitNumber: 2, axisLabel: { show: false } },
    ],
    series: [
      {
        name: 'Price',
        type: 'candlestick',
        data: ohlc,
        itemStyle: {
          color: '#22c55e',
          color0: '#ef4444',
          borderColor: '#22c55e',
          borderColor0: '#ef4444',
        },
      },
      {
        name: 'Volume',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: volumes,
      },
    ],
  };
}

/**
 * Builds an Apache ECharts v5 cumulative L2 order book depth area option ready for setOption().
 */
export function buildEChartsDepthOption(snapshot: DepthSnapshot): EChartsOptionObject {
  const bidSeries = snapshot.bidCurve.map((p) => [p.price, p.cumulative]);
  const askSeries = snapshot.askCurve.map((p) => [p.price, p.cumulative]);

  return {
    title: { text: snapshot.exchange + ' ' + snapshot.symbol + ' L2 Depth', left: 'left' },
    tooltip: { trigger: 'axis' },
    legend: { data: ['Bids', 'Asks'], right: 12 },
    xAxis: { type: 'value', scale: true, name: 'Price' },
    yAxis: { type: 'value', name: 'Cumulative Size' },
    series: [
      {
        name: 'Bids',
        type: 'line',
        step: 'end',
        showSymbol: false,
        areaStyle: { opacity: 0.25 },
        lineStyle: { color: '#22c55e', width: 2 },
        itemStyle: { color: '#22c55e' },
        data: bidSeries,
      },
      {
        name: 'Asks',
        type: 'line',
        step: 'start',
        showSymbol: false,
        areaStyle: { opacity: 0.25 },
        lineStyle: { color: '#ef4444', width: 2 },
        itemStyle: { color: '#ef4444' },
        data: askSeries,
      },
    ],
  };
}

/**
 * Builds an Apache ECharts v5 bar option comparing order book spread (bps) across exchanges.
 */
export function buildEChartsSpreadOption(
  summary: CrossExchangeSpreadSummary,
): EChartsOptionObject {
  const categories = summary.metrics.map((m) => m.exchange);
  const spreadBps = summary.metrics.map((m) => m.spreadBps);
  const deviations = summary.metrics.map((m) => m.deviationFromMedianBps);

  return {
    title: { text: summary.symbol + ' Spread Comparison (bps)', left: 'left' },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { data: ['Spread (bps)', 'Mid Deviation (bps)'], right: 12 },
    xAxis: { type: 'category', data: categories },
    yAxis: { type: 'value', name: 'bps' },
    series: [
      {
        name: 'Spread (bps)',
        type: 'bar',
        data: spreadBps,
        itemStyle: { color: '#3b82f6' },
      },
      {
        name: 'Mid Deviation (bps)',
        type: 'bar',
        data: deviations,
        itemStyle: { color: '#a855f7' },
      },
    ],
  };
}

/**
 * Builds an Apache ECharts v5 horizontal bar option for Hyperliquid annualised funding extremes.
 */
export function buildEChartsFundingOption(
  ranking: HyperliquidFundingRanking,
  title = 'Hyperliquid Annualised Funding Extremes (%)',
): EChartsOptionObject {
  const seen = new Set<string>();
  const combined: HyperliquidFundingMetric[] = [];
  for (const item of [...ranking.highestPositive, ...[...ranking.mostNegative].reverse()]) {
    if (!seen.has(item.coin)) {
      seen.add(item.coin);
      combined.push(item);
    }
  }
  combined.sort((a, b) => a.fundingRateAnnualisedPct - b.fundingRateAnnualisedPct);

  return {
    title: { text: title, left: 'left' },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'value', name: 'Annualised %' },
    yAxis: { type: 'category', data: combined.map((c) => c.coin) },
    series: [
      {
        name: 'Annualised Funding %',
        type: 'bar',
        data: combined.map((c) => ({
          value: c.fundingRateAnnualisedPct,
          itemStyle: { color: c.fundingRateAnnualisedPct >= 0 ? '#22c55e' : '#ef4444' },
        })),
      },
    ],
  };
}
