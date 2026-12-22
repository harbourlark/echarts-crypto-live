import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEChartsCandlestickOption,
  buildEChartsDepthOption,
  buildEChartsFundingOption,
  buildEChartsSpreadOption,
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
} from '../dist/analytics.js';
import { buildDepthSnapshot } from '../dist/depth.js';

describe('echarts-crypto-live/analytics', () => {
  it('computeOrderBookImbalance computes top-N volume, notional, spread bps, and weighted mid', () => {
    const res = computeOrderBookImbalance(
      {
        exchange: 'hyperliquid',
        symbol: 'BTC',
        bids: [
          { price: 100, size: 3 },
          { price: 99, size: 2 },
          { price: 98, size: 5 },
        ],
        asks: [
          { price: 102, size: 1 },
          { price: 103, size: 1 },
          { price: 104, size: 10 },
        ],
      },
      2,
    );

    assert.equal(res.levelsAnalysed, 2);
    assert.equal(res.bestBid, 100);
    assert.equal(res.bestAsk, 102);
    assert.equal(res.midPrice, 101);
    assert.equal(res.weightedMidPrice, 101.5);
    assert.equal(res.spread, 2);
    assert.equal(res.bidVolume, 5);
    assert.equal(res.askVolume, 2);
    assert.equal(res.imbalanceRatio, Number(((5 - 2) / 7).toFixed(4)));
    assert.ok(res.notionalImbalanceRatio > 0);
  });

  it('computeOrderBookImbalance filters invalid levels and handles empty books', () => {
    const res = computeOrderBookImbalance({
      exchange: 'binance',
      symbol: 'ETH',
      bids: [{ price: -1, size: 2 }, { price: Number.NaN, size: 1 }],
      asks: [],
    });

    assert.equal(res.levelsAnalysed, 0);
    assert.equal(res.bestBid, null);
    assert.equal(res.bestAsk, null);
    assert.equal(res.midPrice, null);
    assert.equal(res.spreadBps, null);
    assert.equal(res.imbalanceRatio, 0);
  });

  it('summariseCrossExchangeSpread calculates median mid, best quotes, cross spread, and bps deviations', () => {
    const summary = summariseCrossExchangeSpread({
      symbol: 'BTC',
      timestampMs: 1_700_000_000_000,
      exchanges: [
        {
          exchange: 'hyperliquid',
          market: 'BTC-PERP',
          symbol: 'BTC',
          status: 'ok',
          bestBid: 99_995,
          bestAsk: 100_005,
          midPrice: 100_000,
          spread: 10,
          spreadBps: 1.0,
          latencyMs: 30,
          timestampMs: 1_700_000_000_000,
          bidCurve: [],
          askCurve: [],
        },
        {
          exchange: 'binance',
          market: 'BTCUSDT',
          symbol: 'BTC',
          status: 'ok',
          bestBid: 100_010,
          bestAsk: 100_014,
          midPrice: 100_012,
          spread: 4,
          spreadBps: 0.4,
          latencyMs: 40,
          timestampMs: 1_700_000_000_000,
          bidCurve: [],
          askCurve: [],
        },
        {
          exchange: 'okx',
          market: 'BTC-USDT',
          symbol: 'BTC',
          status: 'error',
          error: 'timeout',
          latencyMs: 5000,
          timestampMs: 1_700_000_000_000,
          bidCurve: [],
          askCurve: [],
        },
      ],
    });

    assert.equal(summary.okCount, 2);
    assert.equal(summary.errorCount, 1);
    assert.equal(summary.medianMidPrice, 100_006);
    assert.equal(summary.bestBid?.exchange, 'binance');
    assert.equal(summary.bestAsk?.exchange, 'hyperliquid');
    assert.equal(summary.crossSpread, -5);
    assert.equal(summary.tightestSpread?.exchange, 'binance');
    assert.equal(summary.widestSpread?.exchange, 'hyperliquid');
    assert.equal(summary.metrics[0]?.exchange, 'binance');
  });

  it('summariseCrossExchangeSpread returns nulls when all exchanges error', () => {
    const summary = summariseCrossExchangeSpread({
      symbol: 'SOL',
      timestampMs: 1_700_000_000_000,
      exchanges: [
        {
          exchange: 'kraken',
          market: 'SOLUSD',
          symbol: 'SOL',
          status: 'error',
          error: 'unavailable',
          latencyMs: 100,
          timestampMs: 1_700_000_000_000,
          bidCurve: [],
          askCurve: [],
        },
      ],
    });

    assert.equal(summary.okCount, 0);
    assert.equal(summary.errorCount, 1);
    assert.equal(summary.medianMidPrice, null);
    assert.equal(summary.tightestSpread, null);
  });

  it('summariseCandles sorts chronologically and computes VWAP, change %, and bar direction counts', () => {
    const summary = summariseCandles([
      { timestamp: 2000, open: 105, high: 112, low: 104, close: 110, volume: 20 },
      { timestamp: 1000, open: 100, high: 106, low: 98, close: 105, volume: 10 },
      { timestamp: 3000, open: 110, high: 110, low: 105, close: 105, volume: 5 },
      { timestamp: 4000, open: 105, high: 106, low: 104, close: 105, volume: 5 },
    ]);

    assert.equal(summary.count, 4);
    assert.equal(summary.open, 100);
    assert.equal(summary.close, 105);
    assert.equal(summary.high, 112);
    assert.equal(summary.low, 98);
    assert.equal(summary.changePct, 5);
    assert.equal(summary.totalVolume, 40);
    assert.equal(summary.upBars, 2);
    assert.equal(summary.downBars, 1);
    assert.equal(summary.flatBars, 1);
    assert.ok(summary.vwap !== null && summary.vwap > 100 && summary.vwap < 112);
  });

  it('summariseCandles returns empty structure for no valid bars', () => {
    const summary = summariseCandles([]);
    assert.equal(summary.count, 0);
    assert.equal(summary.open, null);
    assert.equal(summary.vwap, null);
  });

  it('rankHyperliquidFundingExtremes ranks positive, negative, and open interest notional', () => {
    const ranking = rankHyperliquidFundingExtremes(
      [
        { coin: 'BTC', fundingRateHourly: 0.0000125, markPx: 100_000, midPx: 100_001, openInterest: 500, dayNtlVlm: 2_000_000_000 },
        { coin: 'ETH', fundingRateHourly: -0.00005, markPx: 3_000, midPx: 3_001, openInterest: 10_000, dayNtlVlm: 800_000_000 },
        { coin: 'SOL', fundingRateHourly: 0.0001, markPx: 200, midPx: 200.1, openInterest: 100_000, dayNtlVlm: 500_000_000 },
        { coin: 'BAD', fundingRateHourly: Number.NaN, markPx: 1, midPx: null, openInterest: 1, dayNtlVlm: 1 },
      ],
      2,
    );

    assert.equal(ranking.totalMarkets, 3);
    assert.equal(ranking.highestPositive[0]?.coin, 'SOL');
    assert.equal(ranking.highestPositive[0]?.fundingRateAnnualisedPct, 87.6);
    assert.equal(ranking.mostNegative[0]?.coin, 'ETH');
    assert.equal(ranking.mostNegative[0]?.fundingRateAnnualisedPct, -43.8);
    assert.equal(ranking.byOpenInterest[0]?.coin, 'BTC');
    assert.equal(ranking.byOpenInterest[0]?.openInterestNotional, 50_000_000);
  });

  it('buildEChartsCandlestickOption formats tuples in Apache ECharts [open, close, low, high] order', () => {
    const opt = buildEChartsCandlestickOption(
      [
        { timestamp: 1_700_000_060_000, open: 102, high: 108, low: 101, close: 107, volume: 15 },
        { timestamp: 1_700_000_000_000, open: 100, high: 105, low: 99, close: 102, volume: 10 },
      ],
      'Hyperliquid BTC 1m',
    );

    const series = opt.series;
    assert.equal(series.length, 2);
    assert.equal(series[0].type, 'candlestick');
    assert.deepEqual(series[0].data[0], [100, 102, 99, 105]);
    assert.deepEqual(series[0].data[1], [102, 107, 101, 108]);
    assert.deepEqual(series[1].data, [10, 15]);
  });

  it('buildEChartsDepthOption produces step-line cumulative bid and ask series', () => {
    const snap = buildDepthSnapshot({
      exchange: 'hyperliquid',
      market: 'BTC-PERP',
      symbol: 'BTC',
      bids: [{ price: 100, size: 2 }, { price: 99, size: 3 }],
      asks: [{ price: 101, size: 1 }, { price: 102, size: 4 }],
      latencyMs: 25,
      timestampMs: 1_700_000_000_000,
    });
    const opt = buildEChartsDepthOption(snap);
    assert.equal(opt.series.length, 2);
    assert.deepEqual(opt.series[0].data, [[99, 5], [100, 2]]);
    assert.deepEqual(opt.series[1].data, [[101, 1], [102, 5]]);
  });

  it('buildEChartsSpreadOption maps exchange categories, spread bps, and median deviations', () => {
    const summary = summariseCrossExchangeSpread({
      symbol: 'ETH',
      timestampMs: 1_700_000_000_000,
      exchanges: [
        {
          exchange: 'hyperliquid',
          market: 'ETH-PERP',
          symbol: 'ETH',
          status: 'ok',
          bestBid: 3000,
          bestAsk: 3001,
          midPrice: 3000.5,
          spread: 1,
          spreadBps: 3.333,
          latencyMs: 20,
          timestampMs: 1_700_000_000_000,
          bidCurve: [],
          askCurve: [],
        },
      ],
    });
    const opt = buildEChartsSpreadOption(summary);
    assert.deepEqual(opt.xAxis.data, ['hyperliquid']);
    assert.equal(opt.series.length, 2);
    assert.deepEqual(opt.series[0].data, [3.333]);
  });

  it('buildEChartsFundingOption deduplicates and sorts positive and negative markets', () => {
    const ranking = rankHyperliquidFundingExtremes(
      [
        { coin: 'BTC', fundingRateHourly: 0.00001, markPx: 100_000, midPx: 100_000, openInterest: 100, dayNtlVlm: 1_000_000 },
        { coin: 'DOGE', fundingRateHourly: -0.00002, markPx: 0.3, midPx: 0.3, openInterest: 1_000_000, dayNtlVlm: 500_000 },
      ],
      5,
    );
    const opt = buildEChartsFundingOption(ranking);
    assert.deepEqual(opt.yAxis.data, ['DOGE', 'BTC']);
    assert.equal(opt.series[0].data.length, 2);
    assert.equal(opt.series[0].data[0].itemStyle.color, '#ef4444');
    assert.equal(opt.series[0].data[1].itemStyle.color, '#22c55e');
  });
});
