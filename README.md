# echarts-crypto-live

[![npm version](https://img.shields.io/npm/v/echarts-crypto-live.svg)](https://www.npmjs.com/package/echarts-crypto-live)
[![CI](https://github.com/harbourlark/echarts-crypto-live/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/echarts-crypto-live/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)
![Apache ECharts v5](https://img.shields.io/badge/Apache%20ECharts-v5-aa344d.svg)

Real-time crypto candlestick, L2 order book depth, and 10-exchange spread comparison dashboard built with **Apache ECharts v5**, **TypeScript**, and the [Siebly](https://siebly.io/) exchange SDKs.

Runs locally on Node.js 20+ with zero frontend build step. Read-only public market data, no API keys required.

## What it shows

1. **Interactive candlestick + volume + moving averages (MA7 / MA25)** with synchronised crosshair tooltips and `dataZoom` controls.
2. **Real-time L2 order book depth chart** plotting cumulative bid and ask liquidity, mid price, and spread in basis points.
3. **10-exchange spread and mid-price comparison** across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate, Coinbase, Kraken, and HTX.
4. **Live Hyperliquid WebSocket-to-SSE stream** pushing `candle`, `l2Book`, and `activeAssetCtx` updates (mark price, funding, open interest) into ECharts without polling.

## Architecture

```
 Browser (public/index.html, Apache ECharts v5)
    |   fetch /api/candles, /api/depth, /api/compare      EventSource /api/stream
    v                                                       v
 +------------------------------------------------------------------------+
 | node:http server (src/server.ts)                                       |
 |  strict 400 validation, JSON 404, idempotent SSE teardown, CLI flags   |
 +-----------------------------+------------------------------------------+
                               |                          |
            src/exchanges.ts normalisers          Hyperliquid WebsocketClient
                               |                  (one per SSE client, closed on
            src/clients.ts lazy client cache       disconnect and server close)
                               |
   @siebly/hyperliquid-api  binance  bybit-api  okx-api  bitget-api
   kucoin-api  gateio-api  coinbase-api  @siebly/kraken-api  @siebly/htx-api
```

All exchange transport, base URLs, and WebSocket handling is left to the Siebly SDKs. This project never hardcodes exchange endpoints.

## Quick start

```bash
git clone https://github.com/harbourlark/echarts-crypto-live.git
cd echarts-crypto-live
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3086` in your browser.

## CLI reference

```
echarts-crypto-live [options]

  --port <n>, --port=<n>          HTTP port (default: 3086, or PORT env)
  --host <ip>, --host=<ip>        Bind host (default: 127.0.0.1, or HOST env)
  --coin <c>, --coin=<c>          Default Hyperliquid coin (default: BTC)
  --interval <i>, --interval=<i>  Default interval: 1m, 5m, 15m, 1h, 4h, 1d
  --testnet                       Use Hyperliquid testnet (or HYPERLIQUID_TESTNET=true)
  -v, --version                   Print the version
  -h, --help                      Show help
```

Invalid or unknown arguments print an error and exit with code 2. `SIGINT` and `SIGTERM` close every live stream and the HTTP server, then exit with code 0.

## HTTP API reference

| Route | Query parameters | Response |
| --- | --- | --- |
| `GET /api/health` | none | `{ ok, version, testnet, defaults, exchanges, intervals }` |
| `GET /api/candles` | `exchange` (default `hyperliquid`), `symbol` (default `BTC`), `interval` (default `15m`), `limit` (1 to 500, default 120) | `{ exchange, symbol, interval, count, bars }` |
| `GET /api/depth` | `exchange`, `symbol` | Depth snapshot with best bid/ask, mid, spread bps, cumulative curves |
| `GET /api/compare` | `symbol`, `exchanges` (comma separated or `all`, duplicates removed) | Per-exchange depth summaries |
| `GET /api/analytics/imbalance` | `exchange`, `symbol`, `levels` (1 to 50, default 10) | Order book imbalance, micro-price, and ECharts v5 depth `echartsOption` |
| `GET /api/analytics/spread` | `symbol`, `exchanges` | Cross-exchange spread summary, median mid, and ECharts v5 bar `echartsOption` |
| `GET /api/analytics/funding` | `limit` (1 to 50, default 10) | Hyperliquid annualised funding extremes and ECharts v5 horizontal bar `echartsOption` |
| `GET /api/stream` | `symbol`, `interval` | Server-Sent Events: `ready`, `depth`, `candle`, `ctx`, `error` |

Validation rules:

- `symbol` must be alphanumeric, optionally with a `USDT`, `USDC`, `USD`, or `PERP` suffix. Blank values are rejected.
- `exchange` and every entry in `exchanges` must be one of the 10 supported IDs: `hyperliquid`, `binance`, `bybit`, `okx`, `bitget`, `kucoin`, `gate`, `coinbase`, `kraken`, `htx`.
- `interval` must be one of `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.

Invalid input returns HTTP 400 with `{ "ok": false, "error": "..." }`. Unknown `/api/*` routes return a JSON 404 in the same shape.

### SSE example

```bash
curl -N "http://127.0.0.1:3086/api/stream?symbol=ETH&interval=1m"
```

Each SSE client gets its own Hyperliquid `WebsocketClient`. Teardown is idempotent: it runs once whether the browser disconnects, the socket closes, or the server shuts down.

## Library usage

```ts
import { startServer, getPublicClient } from 'echarts-crypto-live';

const running = await startServer({ host: '127.0.0.1', port: 0, testnet: false });
console.log('listening on', running.port);

// Reuses one cached Siebly SDK client per exchange
const binance = getPublicClient('binance');

await running.close();
```

### Zero-network analytics and ECharts v5 option builders

Import `echarts-crypto-live/analytics` to compute order book imbalance, cross-exchange spread summaries, candle VWAP, and Hyperliquid annualised funding rankings, or build ready-to-render Apache ECharts v5 option objects without making network calls:

```ts
import {
  computeOrderBookImbalance,
  buildEChartsCandlestickOption,
  buildEChartsFundingOption,
  rankHyperliquidFundingExtremes,
} from 'echarts-crypto-live/analytics';
```

## Verification

```bash
npm run typecheck && npm run build && npm test && npm run smoke && npm pack --dry-run
```

`npm run smoke` is a zero-key live mainnet check. It verifies client cache reuse, CLI parsing and exit codes, `/api/health`, 11 HTTP 400 rejections and the JSON 404, Hyperliquid candles and depth, exchange deduplication, 10/10 exchange order books, the live Hyperliquid SSE stream including teardown on disconnect, and all three live `/api/analytics/*` routes.

## Siebly SDKs used

All 10 active Siebly SDKs power this dashboard. Full docs live at [docs.siebly.com](https://docs.siebly.com/), Hyperliquid docs at [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/), and the SDK catalogue at [siebly.io](https://siebly.io/) and [siebly.com](https://siebly.com/).

| Exchange | npm package | Docs and site | GitHub |
| --- | --- | --- | --- |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [siebly.io](https://siebly.io/) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [siebly.com](https://siebly.com/) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [siebly.io](https://siebly.io/) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [siebly.com](https://siebly.com/) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [siebly.io](https://siebly.io/) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [siebly.com](https://siebly.com/) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Security

This project is read-only by default. It only calls public market data endpoints and needs no API keys.

If you extend it with authenticated calls (balances, orders), keep keys out of the browser and the repo, load them from environment variables on the server, use strict IP whitelists on every exchange API key, and grant keys only the minimum permissions they need (for example read-only, no withdrawals). On Hyperliquid, sign with a dedicated API wallet rather than your main wallet key. See [SECURITY.md](SECURITY.md).

## Troubleshooting

- **`EADDRINUSE`**: another process uses port 3086. Run `npx echarts-crypto-live --port=3090`.
- **HTTP 400 from the API**: check the symbol, exchange ID, interval, and limit against the rules above.
- **One exchange shows ERROR in the comparison**: that market may not list the pair (for example a small-cap coin), or the venue may be rate limiting your IP. Other exchanges keep working.
- **SSE stream shows no updates**: confirm outbound WebSocket traffic is allowed, and try `--testnet` only if you meant to use Hyperliquid testnet.
- **Charts are blank behind a proxy**: the dashboard loads ECharts from a CDN, so allow that host or serve a local copy.

## Related projects

- [harbourlark/hono-crypto-market-api](https://github.com/harbourlark/hono-crypto-market-api): Hono REST API over the same 10 Siebly SDKs.
- [harbourlark/trpc-crypto-market-api](https://github.com/harbourlark/trpc-crypto-market-api): end-to-end typed tRPC market data API.
- [sieblyio on GitHub](https://github.com/sieblyio): all Siebly SDK source.

## Licence

MIT
