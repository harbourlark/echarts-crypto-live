#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import {
  WebsocketClient,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import {
  buildEChartsDepthOption,
  buildEChartsFundingOption,
  buildEChartsSpreadOption,
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCrossExchangeSpread,
} from './analytics.js';
import { buildDepthSnapshot } from './depth.js';
import {
  fetchAllExchangeDepths,
  fetchExchangeCandles,
  fetchExchangeOrderBook,
  fetchHyperliquidFundingSnapshot,
  isCandleInterval,
  isExchangeId,
  normaliseBaseAsset,
} from './exchanges.js';
import { ALL_EXCHANGES, ALL_INTERVALS, type CandleInterval, type ExchangeId } from './types.js';

export interface ServerOptions {
  port: number;
  host: string;
  testnet: boolean;
  /** Default Hyperliquid coin shown by the dashboard. */
  coin?: string;
  /** Default candle interval shown by the dashboard. */
  interval?: CandleInterval;
}

export interface RunningServer {
  server: http.Server;
  port: number;
  host: string;
  /** Number of live Hyperliquid SSE streams currently open. */
  activeStreams: () => number;
  /** Idempotent: tears down every SSE stream and WebSocket, then closes the HTTP server. */
  close: () => Promise<void>;
}

export const MAX_CANDLE_LIMIT = 500;
export const MAX_SYMBOL_LENGTH = 20;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const VERSION: string = (() => {
  try {
    const pkg = JSON.parse(readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const silentLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: (...params: unknown[]) => {
    console.error(...params);
  },
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'error' in err) {
    const inner = (err as { error?: unknown }).error;
    if (inner instanceof Error) return inner.message;
  }
  return String(err);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/** Parses a symbol query parameter. Missing uses the fallback; blank or non-alphanumeric is a 400. */
export function parseSymbolParam(raw: string | null, fallback = 'BTC'): string {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw new HttpError(400, 'symbol must not be blank');
  if (!/^[A-Za-z0-9]+([-/_]?(USDT|USDC|USD|PERP))?$/i.test(trimmed) || trimmed.length > MAX_SYMBOL_LENGTH) {
    throw new HttpError(400, 'symbol must be alphanumeric (for example BTC or ETH)');
  }
  return normaliseBaseAsset(trimmed, fallback);
}

export function parseExchangeParam(raw: string | null): ExchangeId {
  if (raw === null) return 'hyperliquid';
  const value = raw.trim().toLowerCase();
  if (!isExchangeId(value)) {
    throw new HttpError(400, 'unknown exchange "' + raw + '"; expected one of ' + ALL_EXCHANGES.join(', '));
  }
  return value;
}

export function parseIntervalParam(raw: string | null, fallback: CandleInterval = '15m'): CandleInterval {
  if (raw === null) return fallback;
  const value = raw.trim();
  if (!isCandleInterval(value)) {
    throw new HttpError(400, 'unknown interval "' + raw + '"; expected one of ' + ALL_INTERVALS.join(', '));
  }
  return value;
}

export function parseLimitParam(raw: string | null, fallback = 120): number {
  if (raw === null) return fallback;
  const value = raw.trim();
  if (!/^\d+$/.test(value)) throw new HttpError(400, 'limit must be a positive integer');
  const n = Number.parseInt(value, 10);
  if (n < 1 || n > MAX_CANDLE_LIMIT) {
    throw new HttpError(400, 'limit must be between 1 and ' + MAX_CANDLE_LIMIT);
  }
  return n;
}

/** Parses a comma separated exchange list, rejecting unknown IDs and removing duplicates. */
export function parseExchangeList(raw: string | null): ExchangeId[] {
  if (raw === null || raw.trim().toLowerCase() === 'all') return [...ALL_EXCHANGES];
  const parts = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  if (parts.length === 0) throw new HttpError(400, 'exchanges must not be blank');
  const unknown = parts.filter((p) => !isExchangeId(p));
  if (unknown.length > 0) {
    throw new HttpError(400, 'unknown exchange(s): ' + unknown.join(', '));
  }
  return [...new Set(parts as ExchangeId[])];
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const publicHtmlPath = path.resolve(__dirname, '../public/index.html');
  const htmlContent = await fs.readFile(publicHtmlPath, 'utf8');
  const defaultCoin = options.coin ?? 'BTC';
  const defaultInterval: CandleInterval = options.interval ?? '15m';
  const streamTeardowns = new Set<() => void>();

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://' + (req.headers.host ?? 'localhost'));
      const q = reqUrl.searchParams;

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'method not allowed');
      }

      if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlContent);
        return;
      }

      if (reqUrl.pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          version: VERSION,
          testnet: options.testnet,
          defaults: { coin: defaultCoin, interval: defaultInterval },
          exchanges: ALL_EXCHANGES,
          intervals: ALL_INTERVALS,
        });
        return;
      }

      if (reqUrl.pathname === '/api/candles') {
        const exchange = parseExchangeParam(q.get('exchange'));
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const interval = parseIntervalParam(q.get('interval'), defaultInterval);
        const limit = parseLimitParam(q.get('limit'));
        const bars = await fetchExchangeCandles(exchange, symbol, interval, limit, options.testnet);
        sendJson(res, 200, { exchange, symbol, interval, count: bars.length, bars });
        return;
      }

      if (reqUrl.pathname === '/api/depth') {
        const exchange = parseExchangeParam(q.get('exchange'));
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const book = await fetchExchangeOrderBook(exchange, symbol, 50, options.testnet);
        sendJson(res, 200, buildDepthSnapshot(book, 25));
        return;
      }

      if (reqUrl.pathname === '/api/compare') {
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const exchanges = parseExchangeList(q.get('exchanges'));
        const comparison = await fetchAllExchangeDepths(symbol, exchanges, 50, options.testnet);
        sendJson(res, 200, comparison);
        return;
      }

      if (reqUrl.pathname === '/api/analytics/imbalance') {
        const exchange = parseExchangeParam(q.get('exchange'));
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const levelsRaw = q.get('levels');
        let levels = 10;
        if (levelsRaw !== null && levelsRaw !== '') {
          const parsed = Number(levelsRaw);
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
            throw new HttpError(400, 'invalid levels: expected an integer between 1 and 50');
          }
          levels = parsed;
        }
        const book = await fetchExchangeOrderBook(exchange, symbol, Math.max(levels, 25), options.testnet);
        const snapshot = buildDepthSnapshot(book, Math.max(levels, 25));
        const imbalance = computeOrderBookImbalance(book, levels);
        sendJson(res, 200, {
          exchange,
          symbol,
          imbalance,
          echartsOption: buildEChartsDepthOption(snapshot),
        });
        return;
      }

      if (reqUrl.pathname === '/api/analytics/spread') {
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const exchanges = parseExchangeList(q.get('exchanges'));
        const comparison = await fetchAllExchangeDepths(symbol, exchanges, 50, options.testnet);
        const summary = summariseCrossExchangeSpread(comparison);
        sendJson(res, 200, {
          symbol,
          summary,
          echartsOption: buildEChartsSpreadOption(summary),
        });
        return;
      }

      if (reqUrl.pathname === '/api/analytics/funding') {
        const limitRaw = q.get('limit');
        let limit = 10;
        if (limitRaw !== null && limitRaw !== '') {
          const parsed = Number(limitRaw);
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
            throw new HttpError(400, 'invalid limit: expected an integer between 1 and 50');
          }
          limit = parsed;
        }
        const entries = await fetchHyperliquidFundingSnapshot(options.testnet);
        const ranking = rankHyperliquidFundingExtremes(entries, limit);
        sendJson(res, 200, {
          count: entries.length,
          ranking,
          echartsOption: buildEChartsFundingOption(ranking),
        });
        return;
      }

      if (reqUrl.pathname === '/api/stream') {
        const symbol = parseSymbolParam(q.get('symbol'), defaultCoin);
        const interval = parseIntervalParam(q.get('interval'), defaultInterval);

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });

        const writeEvent = (eventName: string, data: unknown) => {
          if (res.writableEnded || res.destroyed) return;
          res.write('event: ' + eventName + '\ndata: ' + JSON.stringify(data) + '\n\n');
        };

        writeEvent('ready', { symbol, interval, testnet: options.testnet });

        const wsClient = new WebsocketClient(
          { testnet: options.testnet, connectionTimeout: 10_000, pongTimeout: 5_000 },
          silentLogger,
        );

        wsClient.on('message', (event: WebsocketMessageEvent) => {
          if (event.channel === 'l2Book') {
            const [rawBids, rawAsks] = event.data.levels;
            writeEvent(
              'depth',
              buildDepthSnapshot(
                {
                  exchange: 'hyperliquid',
                  market: event.data.coin + '-PERP',
                  symbol: event.data.coin,
                  bids: rawBids.map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
                  asks: rawAsks.map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
                  latencyMs: 0,
                  timestampMs: event.data.time,
                },
                20,
              ),
            );
          } else if (event.channel === 'candle') {
            const c = event.data;
            writeEvent('candle', {
              timestamp: c.t,
              open: Number(c.o),
              high: Number(c.h),
              low: Number(c.l),
              close: Number(c.c),
              volume: Number(c.v),
            });
          } else if (event.channel === 'activeAssetCtx') {
            const { ctx } = event.data;
            writeEvent('ctx', {
              coin: event.data.coin,
              markPx: Number(ctx.markPx),
              midPx: ctx.midPx ? Number(ctx.midPx) : null,
              funding: Number(ctx.funding),
              openInterest: Number(ctx.openInterest),
              dayNtlVlm: Number(ctx.dayNtlVlm),
              timestampMs: Date.now(),
            });
          }
        });

        wsClient.on('exception', (err: unknown) => {
          writeEvent('error', { message: formatErrorMessage(err) });
        });

        const keepAlive = setInterval(() => {
          if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
        }, 20_000);

        let closed = false;
        const closeOnce = () => {
          if (closed) return;
          closed = true;
          clearInterval(keepAlive);
          streamTeardowns.delete(closeOnce);
          wsClient.removeAllListeners();
          wsClient.closeAll();
          if (!res.writableEnded) res.end();
        };
        streamTeardowns.add(closeOnce);
        req.on('close', closeOnce);
        res.on('close', closeOnce);

        try {
          await wsClient.subscribe([
            { type: 'l2Book', coin: symbol, fast: true },
            { type: 'candle', coin: symbol, interval },
            { type: 'activeAssetCtx', coin: symbol },
          ]);
        } catch (err) {
          writeEvent('error', { message: formatErrorMessage(err) });
          closeOnce();
        }
        return;
      }

      if (reqUrl.pathname.startsWith('/api/')) {
        throw new HttpError(404, 'unknown API route ' + reqUrl.pathname);
      }
      throw new HttpError(404, 'not found');
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { ok: false, error: err.message });
      } else {
        sendJson(res, 500, { ok: false, error: formatErrorMessage(err) });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  let closing: Promise<void> | null = null;
  return {
    server,
    port: addr.port,
    host: addr.address,
    activeStreams: () => streamTeardowns.size,
    close: () => {
      if (!closing) {
        closing = new Promise<void>((resolve, reject) => {
          for (const teardown of [...streamTeardowns]) teardown();
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeAllConnections();
        });
      }
      return closing;
    },
  };
}

const HELP = 'Usage: echarts-crypto-live [options]\n\n' +
  'Start a local real-time Apache ECharts v5 crypto candlestick, L2 order book\n' +
  'depth, and 10-exchange spread dashboard. Read-only, no API keys required.\n\n' +
  'Options:\n' +
  '  --port <n>, --port=<n>          HTTP port (default: 3086, or PORT env)\n' +
  '  --host <ip>, --host=<ip>        Bind host (default: 127.0.0.1, or HOST env)\n' +
  '  --coin <c>, --coin=<c>          Default Hyperliquid coin (default: BTC)\n' +
  '  --interval <i>, --interval=<i>  Default interval: ' + ALL_INTERVALS.join(', ') + ' (default: 15m)\n' +
  '  --testnet                       Use Hyperliquid testnet\n' +
  '  -v, --version                   Print the version\n' +
  '  -h, --help                      Show this help message\n';

export type CliResult = { kind: 'run'; options: ServerOptions } | { kind: 'exit'; code: number; output: string };

export function parseCliArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): CliResult {
  const fail = (message: string): CliResult => ({ kind: 'exit', code: 2, output: 'error: ' + message + '\n\n' + HELP });
  const parsePort = (value: string): number | null => {
    if (!/^\d+$/.test(value)) return null;
    const n = Number.parseInt(value, 10);
    return n >= 0 && n <= 65535 ? n : null;
  };

  const envPort = env.PORT ? parsePort(env.PORT) : 3086;
  if (envPort === null) return fail('PORT env must be an integer between 0 and 65535');
  const options: ServerOptions = {
    port: envPort,
    host: env.HOST ?? '127.0.0.1',
    testnet: env.HYPERLIQUID_TESTNET === 'true',
    coin: 'BTC',
    interval: '15m',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { kind: 'exit', code: 0, output: HELP };
    if (arg === '-v' || arg === '--version') return { kind: 'exit', code: 0, output: VERSION + '\n' };
    if (arg === '--testnet') {
      options.testnet = true;
      continue;
    }
    const match = /^--(port|host|coin|interval)(?:=(.*))?$/.exec(arg);
    if (!match) return fail('unknown option ' + arg);
    const name = match[1];
    let value = match[2];
    if (value === undefined) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return fail('--' + name + ' requires a value');
      i += 1;
    }
    try {
      if (name === 'port') {
        const port = parsePort(value);
        if (port === null) return fail('--port must be an integer between 0 and 65535');
        options.port = port;
      } else if (name === 'host') {
        if (value.trim().length === 0) return fail('--host must not be blank');
        options.host = value.trim();
      } else if (name === 'coin') {
        options.coin = parseSymbolParam(value);
      } else {
        options.interval = parseIntervalParam(value);
      }
    } catch (err) {
      return fail('--' + name + ': ' + formatErrorMessage(err));
    }
  }
  return { kind: 'run', options };
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.kind === 'exit') {
    (cli.code === 0 ? process.stdout : process.stderr).write(cli.output);
    process.exit(cli.code);
  }
  const { options } = cli;
  startServer(options)
    .then((running) => {
      console.log(
        'echarts-crypto-live v' + VERSION + ' listening on http://' + running.host + ':' + running.port +
          ' (Hyperliquid ' + (options.testnet ? 'testnet' : 'mainnet') + ', ' + options.coin + ' ' + options.interval + ')',
      );
      const shutdown = (signal: string) => {
        console.log('Received ' + signal + ', shutting down...');
        running
          .close()
          .then(() => process.exit(0))
          .catch((err) => {
            console.error('Shutdown error:', formatErrorMessage(err));
            process.exit(1);
          });
      };
      process.once('SIGINT', () => shutdown('SIGINT'));
      process.once('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((err) => {
      console.error('Failed to start server:', formatErrorMessage(err));
      process.exit(1);
    });
}
