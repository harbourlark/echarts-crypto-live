// Lazy per-exchange cache of public Siebly REST clients, so repeated requests reuse SDK instances.
import { RestClient as HyperliquidClient } from "@siebly/hyperliquid-api";
import { MainClient as BinanceClient } from "binance";
import { RestClientV5 as BybitClient } from "bybit-api";
import { RestClient as OkxClient } from "okx-api";
import { RestClientV2 as BitgetClient } from "bitget-api";
import { SpotClient as KucoinSpotClient } from "kucoin-api";
import { RestClient as GateClient } from "gateio-api";
import { CBAdvancedTradeClient as CoinbaseClient } from "coinbase-api";
import { SpotClient as KrakenSpotClient } from "@siebly/kraken-api";
import {
  FuturesClient as HtxFuturesClient,
  SpotClient as HtxSpotClient,
} from "@siebly/htx-api";
import type { ExchangeId } from "./types.js";

export interface PublicClientMap {
  hyperliquid: HyperliquidClient;
  binance: BinanceClient;
  bybit: BybitClient;
  okx: OkxClient;
  bitget: BitgetClient;
  kucoin: KucoinSpotClient;
  gate: GateClient;
  coinbase: CoinbaseClient;
  kraken: KrakenSpotClient;
  htx: HtxSpotClient;
}

const cache = new Map<string, PublicClientMap[ExchangeId]>();
let htxFuturesCache: HtxFuturesClient | null = null;

/** Returns a lazily initialised, cached public Siebly REST client for an exchange. */
export function getPublicClient<E extends ExchangeId>(
  exchange: E,
  testnet = false,
): PublicClientMap[E] {
  const key = exchange === "hyperliquid" ? `${exchange}:${testnet ? "testnet" : "mainnet"}` : exchange;
  const existing = cache.get(key);
  if (existing) {
    return existing as PublicClientMap[E];
  }

  let created: PublicClientMap[ExchangeId];
  switch (exchange) {
    case "hyperliquid":
      created = new HyperliquidClient({ testnet });
      break;
    case "binance":
      created = new BinanceClient();
      break;
    case "bybit":
      created = new BybitClient();
      break;
    case "okx":
      created = new OkxClient();
      break;
    case "bitget":
      created = new BitgetClient();
      break;
    case "kucoin":
      created = new KucoinSpotClient();
      break;
    case "gate":
      created = new GateClient();
      break;
    case "coinbase":
      created = new CoinbaseClient();
      break;
    case "kraken":
      created = new KrakenSpotClient();
      break;
    case "htx":
      created = new HtxSpotClient();
      break;
  }

  cache.set(key, created);
  return created as PublicClientMap[E];
}

/** Returns a lazily initialised, cached public HTX Futures REST client for linear swap candles. */
export function getHtxFuturesClient(): HtxFuturesClient {
  if (!htxFuturesCache) {
    htxFuturesCache = new HtxFuturesClient();
  }
  return htxFuturesCache;
}

/** Clears all cached public REST clients (useful for tests or clean teardown). */
export function clearClientCache(): void {
  cache.clear();
  htxFuturesCache = null;
}
