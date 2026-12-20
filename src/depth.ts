import type { BookLevel, DepthPoint, DepthSnapshot, NormalizedOrderBook } from './types.js';

function buildCurve(levels: BookLevel[], ascending: boolean, maxLevels: number): DepthPoint[] {
  const sorted = [...levels]
    .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.price > 0 && l.size > 0)
    .sort((a, b) => (ascending ? a.price - b.price : b.price - a.price))
    .slice(0, maxLevels);

  let cumulative = 0;
  const curve: DepthPoint[] = [];
  for (const level of sorted) {
    cumulative += level.size;
    curve.push({
      price: level.price,
      size: level.size,
      cumulative: Number(cumulative.toFixed(6)),
    });
  }
  return curve;
}

export function buildDepthSnapshot(book: NormalizedOrderBook, maxLevels = 25): DepthSnapshot {
  const bidCurveDesc = buildCurve(book.bids, false, maxLevels);
  const askCurve = buildCurve(book.asks, true, maxLevels);

  const bestBid = bidCurveDesc[0]?.price;
  const bestAsk = askCurve[0]?.price;

  if (bestBid === undefined || bestAsk === undefined) {
    return {
      exchange: book.exchange,
      market: book.market,
      symbol: book.symbol,
      status: 'error',
      error: 'Order book returned empty bids or asks',
      latencyMs: book.latencyMs,
      timestampMs: book.timestampMs,
      bidCurve: [],
      askCurve: [],
    };
  }

  const midPrice = (bestBid + bestAsk) / 2;
  const spread = bestAsk - bestBid;
  const spreadBps = midPrice > 0 ? Number(((spread / midPrice) * 10_000).toFixed(3)) : 0;

  const bidNotional = Number(
    bidCurveDesc.reduce((sum, l) => sum + l.price * l.size, 0).toFixed(2),
  );
  const askNotional = Number(
    askCurve.reduce((sum, l) => sum + l.price * l.size, 0).toFixed(2),
  );

  // Reverse bids so ECharts plots bids left-to-right from lowest price up to bestBid
  const bidCurve = [...bidCurveDesc].reverse();

  return {
    exchange: book.exchange,
    market: book.market,
    symbol: book.symbol,
    status: 'ok',
    bestBid,
    bestAsk,
    midPrice,
    spread,
    spreadBps,
    bidNotional,
    askNotional,
    latencyMs: book.latencyMs,
    timestampMs: book.timestampMs,
    bidCurve,
    askCurve,
  };
}
