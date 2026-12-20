import { startServer } from './server.js';
import type { CandleBar, ComparisonSummary, DepthSnapshot } from './types.js';

interface HealthPayload {
  ok: boolean;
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

async function readSseEvents(url: string, targetCount: number, timeoutMs: number): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events: string[] = [];

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) {
      throw new Error(`SSE endpoint returned HTTP ${res.status}`);
    }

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
    if (!(err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  return events;
}

async function main(): Promise<void> {
  const running = await startServer({ host: '127.0.0.1', port: 0, testnet: false });
  const baseUrl = `http://127.0.0.1:${running.port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = (await healthRes.json()) as HealthPayload;
    if (!health.ok || health.exchanges.length !== 10) {
      throw new Error(`Unexpected health payload: ${JSON.stringify(health)}`);
    }
    console.log(`[1/5] /api/health ok (${health.exchanges.length} exchanges, ${health.intervals.length} intervals)`);

    // 2. Hyperliquid BTC 15m candles
    const candlesRes = await fetch(`${baseUrl}/api/candles?exchange=hyperliquid&symbol=BTC&interval=15m&limit=40`);
    const candles = (await candlesRes.json()) as CandlesPayload;
    if (candles.count < 10) {
      throw new Error(`Expected >=10 candles, got ${candles.count}`);
    }
    const latest = candles.bars[candles.bars.length - 1];
    console.log(`[2/5] /api/candles Hyperliquid BTC 15m ok (${candles.count} bars, latest close=$${latest.close.toFixed(2)})`);

    // 3. Hyperliquid ETH depth snapshot
    const depthRes = await fetch(`${baseUrl}/api/depth?exchange=hyperliquid&symbol=ETH`);
    const depth = (await depthRes.json()) as DepthSnapshot;
    if (depth.status !== 'ok' || depth.bidCurve.length === 0 || depth.askCurve.length === 0) {
      throw new Error(`Depth check failed: ${depth.error ?? 'empty curve'}`);
    }
    console.log(
      `[3/5] /api/depth Hyperliquid ETH ok (mid=$${depth.midPrice?.toFixed(2)}, spread=${depth.spreadBps?.toFixed(3)} bps, ${depth.bidCurve.length}b/${depth.askCurve.length}a levels)`,
    );

    // 4. All 10 exchanges comparison on BTC
    const compareRes = await fetch(`${baseUrl}/api/compare?symbol=BTC`);
    const compare = (await compareRes.json()) as ComparisonSummary;
    const okCount = compare.exchanges.filter((e) => e.status === 'ok').length;
    const failed = compare.exchanges.filter((e) => e.status !== 'ok');
    console.log(`[4/5] /api/compare BTC: ${okCount}/${compare.exchanges.length} exchanges ok`);
    for (const ex of compare.exchanges) {
      if (ex.status === 'ok') {
        console.log(
          `      - ${ex.exchange.padEnd(11)} ${ex.market.padEnd(10)} mid=$${ex.midPrice?.toFixed(2)} spread=${ex.spreadBps?.toFixed(3)} bps (${ex.latencyMs}ms)`,
        );
      } else {
        console.log(`      - ${ex.exchange.padEnd(11)} ERROR: ${ex.error}`);
      }
    }
    if (okCount !== 10) {
      throw new Error(`Expected 10/10 exchanges ok, got ${okCount}/10 (${failed.map((f) => f.exchange).join(', ')})`);
    }

    // 5. Live Hyperliquid WebSocket-to-SSE stream
    const sseEvents = await readSseEvents(`${baseUrl}/api/stream?symbol=BTC&interval=15m`, 3, 12_000);
    if (sseEvents.length < 1) {
      throw new Error('Did not receive live Hyperliquid SSE events within timeout');
    }
    console.log(`[5/5] /api/stream Hyperliquid BTC live SSE ok (received ${sseEvents.length} events: ${sseEvents.join(', ')})`);

    console.log('ALL 5 LIVE MAINNET SMOKE CHECKS PASSED.');
  } finally {
    await running.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Smoke test failed:', err);
    process.exit(1);
  });
