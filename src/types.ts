export const ALL_EXCHANGES = [
  'hyperliquid',
  'binance',
  'bybit',
  'okx',
  'bitget',
  'kucoin',
  'gate',
  'coinbase',
  'kraken',
  'htx',
] as const;

export type ExchangeId = (typeof ALL_EXCHANGES)[number];

export const ALL_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;

export type CandleInterval = (typeof ALL_INTERVALS)[number];

export interface CandleBar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BookLevel {
  price: number;
  size: number;
}

export interface NormalizedOrderBook {
  exchange: ExchangeId;
  market: string;
  symbol: string;
  bids: BookLevel[];
  asks: BookLevel[];
  latencyMs: number;
  timestampMs: number;
}

export interface DepthPoint {
  price: number;
  size: number;
  cumulative: number;
}

export interface DepthSnapshot {
  exchange: ExchangeId;
  market: string;
  symbol: string;
  status: 'ok' | 'error';
  error?: string;
  bestBid?: number;
  bestAsk?: number;
  midPrice?: number;
  spread?: number;
  spreadBps?: number;
  bidNotional?: number;
  askNotional?: number;
  latencyMs: number;
  timestampMs: number;
  bidCurve: DepthPoint[];
  askCurve: DepthPoint[];
}

export interface ComparisonSummary {
  symbol: string;
  timestampMs: number;
  exchanges: DepthSnapshot[];
}

export interface HyperliquidFundingEntry {
  coin: string;
  fundingRateHourly: number;
  markPx: number;
  midPx: number | null;
  openInterest: number;
  dayNtlVlm: number;
}
