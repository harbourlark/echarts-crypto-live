# Contributing

Thanks for helping improve echarts-crypto-live.

## Setup

```bash
npm install
npm run typecheck && npm run build && npm run smoke
```

`npm run smoke` hits live public mainnet endpoints and needs no API keys.

## Guidelines

- Strict TypeScript, no `any` casts to silence errors. Reuse the types exported by the Siebly SDKs.
- Always go through the Siebly SDK clients (`src/clients.ts`). Do not hardcode exchange REST or WebSocket URLs or add raw fetch calls to exchanges.
- Keep all 10 supported exchanges working: Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate, Coinbase, Kraken, and HTX.
- New query parameters need HTTP 400 validation and a smoke check.
- Update `CHANGELOG.md` and `README.md` with any user-facing change.

## Pull requests

Keep PRs focused, describe the change and how you tested it, and make sure `npm run typecheck`, `npm run build`, and `npm run smoke` all pass.
