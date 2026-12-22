# Changelog

All notable changes to this project will be documented in this file.

## [0.2.0] - 2026-12-22

### Added
- Pure zero-network `echarts-crypto-live/analytics` subpath (`src/analytics.ts`): `computeOrderBookImbalance`, `summariseCrossExchangeSpread`, `summariseCandles`, `rankHyperliquidFundingExtremes`, plus Apache ECharts v5 option builders (`buildEChartsCandlestickOption`, `buildEChartsDepthOption`, `buildEChartsSpreadOption`, `buildEChartsFundingOption`).
- Live Hyperliquid funding snapshot helper (`fetchHyperliquidFundingSnapshot`) backed by `@siebly/hyperliquid-api` (`getPerpAssetContexts`).
- Three typed HTTP analytics routes returning both structured metrics and ready-to-render Apache ECharts v5 `echartsOption` payloads: `GET /api/analytics/imbalance`, `GET /api/analytics/spread`, and `GET /api/analytics/funding`.
- Deterministic 11-test `node:test` unit suite (`test/analytics.test.mjs`) wired into `npm test`, `prepublishOnly`, and Node 20/22 GitHub Actions CI.
- Expanded live mainnet smoke suite from 9 to 12 checks covering all three analytics endpoints.

## [0.1.1] - 2026-12-21

### Added
- Lazy per-exchange public Siebly REST client cache (`src/clients.ts`: `getPublicClient`, `getHtxFuturesClient`, `clearClientCache`) with separate Hyperliquid mainnet and testnet instances.
- Strict HTTP 400 validation for `symbol`, `exchange`, `exchanges`, `interval`, and `limit` (1 to 500), with exchange list deduplication.
- JSON 404 (`{ ok: false, error }`) for unknown `/api/*` routes, and `version` and `defaults` in `/api/health`.
- CLI flags `--port=`, `--host=`, `--coin=`, `--interval=`, `-v`/`--version`, exit code 2 on invalid args, `realpathSync` entrypoint detection, and graceful `SIGINT`/`SIGTERM` shutdown.
- `RunningServer.activeStreams()` and an idempotent `close()` that tears down every live stream.
- Expanded zero-key live mainnet smoke test (9 checks).
- `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, package `exports`, and an expanded `README.md`.

### Changed
- Unknown exchanges, intervals, and malformed symbols now return HTTP 400 instead of silently falling back to defaults.
- Hyperliquid SSE teardown is idempotent and runs on client disconnect and on server close.
- The dashboard reads its default coin and interval from `/api/health`.

## [0.1.0] - 2026-12-20

### Added
- Initial release: Apache ECharts v5 candlestick, L2 depth, and 10-exchange spread dashboard with a live Hyperliquid WebSocket-to-SSE stream.
