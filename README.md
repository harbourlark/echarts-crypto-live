# echarts-crypto-live

Real-time crypto candlestick, L2 order book depth, and 10-exchange spread comparison dashboard built with **Apache ECharts v5** and **TypeScript**.

Runs locally on Node.js 20+ with zero frontend build step and no API keys required.

## What it shows

1. **Interactive Candlestick + Volume + Moving Averages (MA7 / MA25)** with synchronized crosshair tooltips and `dataZoom` mouse-wheel and slider controls.
2. **Real-Time L2 Order Book Depth Chart** plotting cumulative bid and ask liquidity curves, mid price, and spread in basis points.
3. **10-Exchange Spread & Mid-Price Comparison** fetching live order books in parallel across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX.
4. **Live Hyperliquid WebSocket-to-SSE Stream** pushing real-time `candle`, `l2Book`, and `activeAssetCtx` updates (mark price, 1h funding rate, open interest) directly into ECharts without polling.

## Quick start

```bash
git clone https://github.com/harbourlark/echarts-crypto-live.git
cd echarts-crypto-live
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3086` in your browser.

### CLI options

```bash
node dist/server.js --port 3086 --host 127.0.0.1
node dist/server.js --testnet   # Use Hyperliquid testnet
```

### Live mainnet smoke check

Verify all endpoints, all 10 exchange order books, and the live Hyperliquid WebSocket-to-SSE stream in one command (no API keys required):

```bash
npm run smoke
```

## HTTP & SSE endpoints

- `GET /api/health` - service health, supported exchanges, and intervals
- `GET /api/candles?exchange=hyperliquid&symbol=BTC&interval=15m&limit=120` - normalised OHLCV bars for any of the 10 exchanges
- `GET /api/depth?exchange=hyperliquid&symbol=BTC` - cumulative L2 bid/ask depth curves and spread in bps
- `GET /api/compare?symbol=BTC` - parallel order book comparison across all 10 exchanges
- `GET /api/stream?symbol=BTC&interval=15m` - Server-Sent Events stream backed by Hyperliquid WebSockets (`candle`, `l2Book`, `activeAssetCtx`)

## Exchange SDKs used

All exchange REST and WebSocket connections are handled directly by the typed TypeScript SDKs from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com) | [docs.siebly.com](https://docs.siebly.com/)):

| Exchange | Package | GitHub |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) ([docs](https://docs.siebly.com/hyperliquid/)) |
| Binance | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## API key security note

This dashboard uses public market data endpoints only and does not require API keys. If you extend the server with private account or trading endpoints, always configure strict IP whitelists on your exchange API keys, grant only the minimum permissions required for your use case, and use dedicated API/agent wallets for Hyperliquid rather than your main wallet key.

## Licence

MIT
