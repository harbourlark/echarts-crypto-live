# Security policy

## Scope

echarts-crypto-live is a read-only dashboard. It calls public market data endpoints through the Siebly SDKs and needs no API keys. It binds to `127.0.0.1` by default; only bind to other interfaces on networks you trust.

## Reporting a vulnerability

Please open a private security advisory on [GitHub](https://github.com/harbourlark/echarts-crypto-live/security/advisories/new) rather than a public issue. Include steps to reproduce and the affected version. You should get a reply within a few working days.

For issues inside an exchange SDK itself, report them on the relevant repository under [github.com/sieblyio](https://github.com/sieblyio).

## Extending with API keys

If you add authenticated calls:

- Keep keys on the server, load them from environment variables, and never commit or send them to the browser.
- Use strict IP whitelists on every exchange API key.
- Grant only the minimum permissions needed (read-only where possible, never withdrawals).
- On Hyperliquid, sign with a dedicated API wallet instead of your main wallet key. See [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/).

## Supported versions

Only the latest published version receives fixes.
