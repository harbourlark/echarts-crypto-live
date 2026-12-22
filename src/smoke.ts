import { clearClientCache, getHtxFuturesClient, getPublicClient } from './clients.js';
import { parseCliArgs, startServer, VERSION } from './server.js';
import { ALL_EXCHANGES, type CandleBar, type ComparisonSummary, type DepthSnapshot } from './types.js';

interface HealthPayload {
  ok: boolean;
  version: string;
  exchanges: string[];
  intervals: string[];
}

interface CandlesPayload {
  exchange: string;
  symbol: string;
  interval: string;
  count: number;
  bars: CandleBar[];
}

const TOTAL = 12;
let step = 0;
function pass(message: string): void {
  step += 1;
  console.log('[' + step + '/' + TOTAL + '] ' + message);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readSseEvents(url: string, targetCount: number, timeoutMs: number): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events: string[] = [];
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error('SSE endpoint returned HTTP ' + res.status);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (events.length < targetCount) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const match = frame.match(/^event:\s*(\S+)/m);
        if (match && match[1] !== 'ready') {
          events.push(match[1]);
          if (events.length >= targetCount) break;
        }
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === 'AbortError')) throw err;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return events;
}

async function main(): Promise<void> {
  // 1. Client cache reuse (no network)
  clearClientCache();
  for (const exchange of ALL_EXCHANGES) {
    if (getPublicClient(exchange) !== getPublicClient(exchange)) {
      throw new Error('Client cache did not reuse the ' + exchange + ' client');
    }
  }
  if (getPublicClient('hyperliquid', true) === getPublicClient('hyperliquid', false)) {
    throw new Error('Hyperliquid testnet and mainnet clients must be separate');
  }
  if (getHtxFuturesClient() !== getHtxFuturesClient()) throw new Error('HTX futures client not cached');
  const before = getPublicClient('binance');
  clearClientCache();
  if (getPublicClient('binance') === before) throw new Error('clearClientCache did not reset the cache');
  pass('client cache reuse ok (' + ALL_EXCHANGES.length + ' exchanges + HTX futures, clear resets)');

  // 2. CLI parsing (no network)
  const cliChecks: Array<[string[], number]> = [
    [['--port=0', '--host=127.0.0.1', '--coin=eth', '--interval=1h'], -1],
    [['--version'], 0],
    [['--help'], 0],
    [['--port=99999'], 2],
    [['--interval=7m'], 2],
    [['--coin=BT$C'], 2],
    [['--bogus'], 2],
  ];
  for (const [args, expected] of cliChecks) {
    const result = parseCliArgs(args, {});
    const code = result.kind === 'run' ? -1 : result.code;
    if (code !== expected) throw new Error('CLI ' + args.join(' ') + ' gave ' + code + ', expected ' + expected);
  }
  pass('CLI flags ok (--port=/--host=/--coin=/--interval=/--version/--help, exit 2 on invalid args)');

  const running = await startServer({ host: '127.0.0.1', port: 0, testnet: false });
  const baseUrl = 'http://127.0.0.1:' + running.port;

  try {
    // 3. Health
    const health = (await (await fetch(baseUrl + '/api/health')).json()) as HealthPayload;
    if (!health.ok || health.exchanges.length !== 10 || health.version !== VERSION) {
      throw new Error('Unexpected health payload: ' + JSON.stringify(health));
    }
    pass('/api/health ok (v' + health.version + ', ' + health.exchanges.length + ' exchanges, ' + health.intervals.length + ' intervals)');

    // 4. Validation 400s and 404s
    const rejects: Array<[string, number]> = [
      ['/api/candles?exchange=nope', 400],
      ['/api/candles?symbol=%20', 400],
      ['/api/candles?symbol=BT%24C', 400],
      ['/api/candles?interval=7m', 400],
      ['/api/candles?limit=0', 400],
      ['/api/candles?limit=9999', 400],
      ['/api/candles?limit=abc', 400],
      ['/api/depth?exchange=foo', 400],
      ['/api/compare?exchanges=binance,foo', 400],
      ['/api/compare?exchanges=%2C', 400],
      ['/api/stream?interval=2m', 400],
      ['/api/does-not-exist', 404],
    ];
    for (const [route, status] of rejects) {
      const res = await fetch(baseUrl + route);
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (res.status !== status || body.ok !== false || !body.error) {
        throw new Error(route + ' returned ' + res.status + ' ' + JSON.stringify(body) + ', expected ' + status);
      }
    }
    pass('validation ok (' + (rejects.length - 1) + ' HTTP 400 rejections, JSON 404 for unknown /api/* route)');

    // 5. Hyperliquid candles
    const candles = (await (await fetch(baseUrl + '/api/candles?exchange=hyperliquid&symbol=BTC&interval=15m&limit=40')).json()) as CandlesPayload;
    if (candles.count < 10) throw new Error('Expected >=10 candles, got ' + candles.count);
    const latest = candles.bars[candles.bars.length - 1];
    pass('/api/candles Hyperliquid BTC 15m ok (' + candles.count + ' bars, latest close=$' + latest.close.toFixed(2) + ')');

    // 6. Hyperliquid depth
    const depth = (await (await fetch(baseUrl + '/api/depth?exchange=hyperliquid&symbol=ETH')).json()) as DepthSnapshot;
    if (depth.status !== 'ok' || depth.bidCurve.length === 0 || depth.askCurve.length === 0) {
      throw new Error('Depth check failed: ' + (depth.error ?? 'empty curve'));
    }
    pass('/api/depth Hyperliquid ETH ok (mid=$' + depth.midPrice?.toFixed(2) + ', spread=' + depth.spreadBps?.toFixed(3) + ' bps)');

    // 7. Exchange deduplication
    const dedup = (await (await fetch(baseUrl + '/api/compare?symbol=BTC&exchanges=binance,BINANCE,okx,binance')).json()) as ComparisonSummary;
    const ids = dedup.exchanges.map((e) => e.exchange);
    if (ids.length !== 2 || !ids.includes('binance') || !ids.includes('okx')) {
      throw new Error('Deduplication failed: ' + ids.join(','));
    }
    pass('/api/compare dedup ok (binance,BINANCE,okx,binance -> ' + ids.join(',') + ')');

    // 8. All 10 exchanges
    const compare = (await (await fetch(baseUrl + '/api/compare?symbol=BTC')).json()) as ComparisonSummary;
    const ok = compare.exchanges.filter((e) => e.status === 'ok');
    for (const ex of compare.exchanges) {
      console.log('      - ' + ex.exchange.padEnd(11) + ' ' + (ex.status === 'ok' ? ex.market.padEnd(10) + ' mid=$' + ex.midPrice?.toFixed(2) + ' (' + ex.latencyMs + 'ms)' : 'ERROR: ' + ex.error));
    }
    if (ok.length !== 10) throw new Error('Expected 10/10 exchanges ok, got ' + ok.length + '/10');
    pass('/api/compare BTC ok (10/10 exchanges)');

    // 9. Live SSE plus idempotent teardown on client disconnect
    const events = await readSseEvents(baseUrl + '/api/stream?symbol=BTC&interval=15m', 3, 12_000);
    if (events.length < 1) throw new Error('No live Hyperliquid SSE events within timeout');
    for (let i = 0; i < 20 && running.activeStreams() > 0; i += 1) await sleep(100);
    if (running.activeStreams() !== 0) throw new Error('SSE stream not torn down after disconnect');
    pass('/api/stream Hyperliquid BTC live SSE ok (' + events.length + ' events: ' + events.join(', ') + '; teardown ok, 0 active streams)');

    // 10. /api/analytics/imbalance
    const imbRes = await fetch(baseUrl + '/api/analytics/imbalance?exchange=hyperliquid&symbol=BTC&levels=10');
    if (imbRes.status !== 200) throw new Error('/api/analytics/imbalance returned ' + imbRes.status);
    const imbPayload = (await imbRes.json()) as {
      imbalance: { bestBid: number; bestAsk: number; imbalanceRatio: number };
      echartsOption: { series: unknown[] };
    };
    if (imbPayload.imbalance.bestBid <= 0 || imbPayload.imbalance.bestAsk <= 0 || imbPayload.echartsOption.series.length !== 2) {
      throw new Error('Unexpected /api/analytics/imbalance payload');
    }
    pass('/api/analytics/imbalance Hyperliquid BTC ok (ratio=' + imbPayload.imbalance.imbalanceRatio + ', ECharts depth option ready)');

    // 11. /api/analytics/spread
    const spreadRes = await fetch(baseUrl + '/api/analytics/spread?symbol=BTC&exchanges=hyperliquid,binance,okx');
    if (spreadRes.status !== 200) throw new Error('/api/analytics/spread returned ' + spreadRes.status);
    const spreadPayload = (await spreadRes.json()) as {
      summary: { okCount: number; medianMidPrice: number; tightestSpread: { exchange: string; spreadBps: number } };
      echartsOption: { series: unknown[] };
    };
    if (spreadPayload.summary.okCount !== 3 || !spreadPayload.summary.tightestSpread || spreadPayload.echartsOption.series.length !== 2) {
      throw new Error('Unexpected /api/analytics/spread payload');
    }
    pass('/api/analytics/spread ok (3/3 venues, median=$' + spreadPayload.summary.medianMidPrice.toFixed(2) + ', tightest=' + spreadPayload.summary.tightestSpread.exchange + ')');

    // 12. /api/analytics/funding
    const fundRes = await fetch(baseUrl + '/api/analytics/funding?limit=5');
    if (fundRes.status !== 200) throw new Error('/api/analytics/funding returned ' + fundRes.status);
    const fundPayload = (await fundRes.json()) as {
      count: number;
      ranking: { totalMarkets: number; highestPositive: Array<{ coin: string; fundingRateAnnualisedPct: number }> };
      echartsOption: { series: unknown[] };
    };
    if (fundPayload.count < 50 || fundPayload.ranking.highestPositive.length !== 5 || fundPayload.echartsOption.series.length !== 1) {
      throw new Error('Unexpected /api/analytics/funding payload');
    }
    const topFund = fundPayload.ranking.highestPositive[0]!;
    pass('/api/analytics/funding ok (' + fundPayload.count + ' Hyperliquid perps, top=' + topFund.coin + ' ' + topFund.fundingRateAnnualisedPct + '% ann.)');

    console.log('ALL ' + TOTAL + ' LIVE MAINNET SMOKE CHECKS PASSED.');
  } finally {
    await running.close();
    await running.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Smoke test failed:', err);
    process.exit(1);
  });
