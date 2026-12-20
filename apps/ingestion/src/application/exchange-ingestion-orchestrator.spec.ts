import { describe, expect, it, vi } from 'vitest';
import { type Clock } from '@arb/domain';
import { type ExchangeHealth, type NormalizedTickEvent } from '@arb/contracts';
import {
  type MarketDataSourcePort,
  type RestFallbackPort,
  type WsConnectionState,
} from '../domain/ports/market-data-source.port.js';
import { type TickPublisherPort } from '../domain/ports/tick-publisher.port.js';
import { type HealthReporterPort } from '../domain/ports/health-reporter.port.js';
import { ExchangeIngestionOrchestrator } from './exchange-ingestion-orchestrator.js';

function createFakeClock(initialMs = 1_000): { clock: Clock; advance: (ms: number) => void } {
  let now = initialMs;
  return {
    clock: {
      nowMs: () => now,
      nowIso: () => new Date(now).toISOString(),
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function makeTick(
  exchange: NormalizedTickEvent['exchange'],
  source: NormalizedTickEvent['source'],
  timestampMs: number,
  volume24hUsd: number | null = 1_000_000,
): NormalizedTickEvent {
  return {
    exchange,
    pair: 'BTC-USDT',
    bid: 95000,
    ask: 95005,
    bidQty: 1,
    askQty: 1,
    volume24hUsd,
    source,
    timestampMs,
  };
}

describe('ExchangeIngestionOrchestrator', () => {
  it('manages lifecycle, failover (>15s CCXT, direct fallback, >30s down, 10s WS recovery), and 60s volume refresh', async () => {
    const { clock, advance } = createFakeClock(1_000);
    const publishedTicks: NormalizedTickEvent[] = [];
    const healthReports: ExchangeHealth[] = [];
    const volumeUpdates: ReadonlyMap<string, number>[] = [];

    let wsCallback: ((tick: NormalizedTickEvent) => void) | null = null;
    let wsState: WsConnectionState = 'connected';
    let ccxtShouldFail = false;
    let directShouldFail = false;

    const primary: MarketDataSourcePort = {
      exchange: 'binance',
      start: async (onTick) => {
        wsCallback = onTick;
      },
      stop: async () => {
        wsState = 'disconnected';
      },
      getLastTickAtMs: () => null,
      getWsState: () => wsState,
      getReconnectCount: () => 0,
      updateVolumeCache: (volumes) => {
        volumeUpdates.push(volumes);
      },
    };

    const ccxtFallback: RestFallbackPort = {
      exchange: 'binance',
      fetchAllTickers: async () => {
        if (ccxtShouldFail) {
          throw new Error('CCXT parse error');
        }
        return {
          ticks: [makeTick('binance', 'ccxt_rest_fallback', clock.nowMs())],
          latencyMs: 42,
        };
      },
    };

    const directFallback: RestFallbackPort = {
      exchange: 'binance',
      fetchAllTickers: async () => {
        if (directShouldFail) {
          throw new Error('Direct REST timeout');
        }
        return {
          ticks: [makeTick('binance', 'direct_rest_fallback', clock.nowMs(), 2_500_000)],
          latencyMs: 65,
        };
      },
    };

    const publisher: TickPublisherPort = {
      publishTick: async (tick) => {
        publishedTicks.push(tick);
      },
      publishBatch: async (ticks) => {
        publishedTicks.push(...ticks);
      },
      close: async () => {},
    };

    const healthReporter: HealthReporterPort = {
      reportHealth: async (health) => {
        healthReports.push(health);
      },
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [{ exchange: 'binance', primary, ccxtFallback, directFallback }],
      publisher,
      healthReporter,
      clock,
      options: {
        checkIntervalMs: 60_000,
        volumeRefreshIntervalMs: 60_000,
        failoverConfig: {
          staleAfterMs: 15_000,
          downAfterMs: 30_000,
          wsRecoveryStableMs: 10_000,
          ccxtConsecutiveFailuresThreshold: 1,
        },
      },
    });

    await orchestrator.start();
    // Initial volume seed runs in background; flush microtasks
    await Promise.resolve();
    expect(volumeUpdates.length).toBeGreaterThanOrEqual(1);
    expect(volumeUpdates[0]?.get('BTC-USDT')).toBe(2_500_000);

    // 1. Primary WS tick -> healthy (wait >25ms for micro-batch flush)
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    await orchestrator.runHealthAndFailoverTick();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(healthReports.at(-1)?.status).toBe('healthy');
    expect(healthReports.at(-1)?.activeSource).toBe('ws_direct');
    expect(publishedTicks).toHaveLength(1);

    // 2. Stall > 15s -> triggers ccxt_rest_fallback (degraded)
    wsState = 'disconnected';
    advance(16_000);
    await orchestrator.runHealthAndFailoverTick();
    expect(orchestrator.getExchangeState('binance')).toEqual({
      activeSource: 'ccxt_rest_fallback',
      status: 'degraded',
    });
    expect(publishedTicks.at(-1)?.source).toBe('ccxt_rest_fallback');
    expect(healthReports.at(-1)?.restLatencyP50Ms).toBe(42);

    // 3. CCXT fails -> escalates to direct_rest_fallback
    ccxtShouldFail = true;
    advance(5_000);
    await orchestrator.runHealthAndFailoverTick();
    expect(orchestrator.getExchangeState('binance')?.activeSource).toBe('direct_rest_fallback');
    expect(publishedTicks.at(-1)?.source).toBe('direct_rest_fallback');

    // 4. Direct REST also fails for > 30s -> marked down
    directShouldFail = true;
    advance(35_000);
    await orchestrator.runHealthAndFailoverTick();
    expect(orchestrator.getExchangeState('binance')?.status).toBe('down');
    expect(healthReports.at(-1)?.staleSymbolCount).toBe(1);

    // 5. WS reconnects and delivers stable ticks for 10s -> recovers to ws_direct
    wsState = 'connected';
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    advance(10_500);
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    await orchestrator.runHealthAndFailoverTick();
    expect(orchestrator.getExchangeState('binance')).toEqual({
      activeSource: 'ws_direct',
      status: 'healthy',
    });

    await orchestrator.stop();
  });

  it('isolates startup errors of one exchange so others continue running', async () => {
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const failingPrimary: MarketDataSourcePort = {
      exchange: 'okx',
      start: async () => {
        throw new Error('boom');
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
    };

    const healthyPrimary: MarketDataSourcePort = {
      exchange: 'binance',
      start: async () => {},
      stop: async () => {},
      getLastTickAtMs: () => null,
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [
        { exchange: 'okx', primary: failingPrimary },
        { exchange: 'binance', primary: healthyPrimary },
      ],
      publisher: {
        publishTick: async () => {},
        publishBatch: async () => {},
        close: async () => {},
      },
      healthReporter: { reportHealth: async () => {} },
      logger,
    });

    await expect(orchestrator.start()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(orchestrator.getExchangeState('binance')).not.toBeNull();
    expect(orchestrator.getExchangeState('unknown' as never)).toBeNull();
    await orchestrator.stop();
  });

  it('coalesces WS ticks per exchange:pair in a 25ms micro-batch and flushes remaining on stop()', async () => {
    const { clock } = createFakeClock(1_000);
    const batches: NormalizedTickEvent[][] = [];
    let wsCallback: ((tick: NormalizedTickEvent) => void) | null = null;

    const primary: MarketDataSourcePort = {
      exchange: 'binance',
      start: async (onTick) => {
        wsCallback = onTick;
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
    };

    const closeSpy = vi.fn(async () => {});
    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [{ exchange: 'binance', primary }],
      publisher: {
        publishTick: async () => {},
        publishBatch: async (ticks) => {
          batches.push(ticks);
        },
        close: closeSpy,
      },
      healthReporter: { reportHealth: async () => {} },
      clock,
    });

    await orchestrator.start();

    // Two ticks for BTC-USDT within 25ms -> coalesced to latest; one for ETH-USDT
    wsCallback!({ ...makeTick('binance', 'ws_direct', 1_000), bid: 95000 });
    wsCallback!({ ...makeTick('binance', 'ws_direct', 1_010), bid: 95010 });
    wsCallback!({ ...makeTick('binance', 'ws_direct', 1_015), pair: 'ETH-USDT', bid: 3400 });

    // Not flushed yet synchronously
    expect(batches).toHaveLength(0);

    // Wait >25ms for micro-batch flush
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(batches[0]?.find((t) => t.pair === 'BTC-USDT')?.bid).toBe(95010);

    // Emit another tick and call stop() concurrently twice -> flushes on stop and closes once
    wsCallback!({ ...makeTick('binance', 'ws_direct', 1_050), bid: 95020 });
    await Promise.all([orchestrator.stop(), orchestrator.stop()]);
    expect(batches).toHaveLength(2);
    expect(batches[1]?.[0]?.bid).toBe(95020);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('treats empty CCXT fallback response as failure and prunes stale pairs after 5m in ws_direct', async () => {
    const { clock, advance } = createFakeClock(1_000);
    const healthReports: ExchangeHealth[] = [];
    let wsCallback: ((tick: NormalizedTickEvent) => void) | null = null;

    const primary: MarketDataSourcePort = {
      exchange: 'okx',
      start: async (onTick) => {
        wsCallback = onTick;
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
      getWsState: () => 'connected',
    };

    const ccxtFallback: RestFallbackPort = {
      exchange: 'okx',
      fetchAllTickers: async () => ({ ticks: [], latencyMs: 10 }),
    };

    const directFallback: RestFallbackPort = {
      exchange: 'okx',
      fetchAllTickers: async () => ({
        ticks: [makeTick('okx', 'direct_rest_fallback', clock.nowMs())],
        latencyMs: 15,
      }),
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [{ exchange: 'okx', primary, ccxtFallback, directFallback }],
      publisher: {
        publishTick: async () => {},
        publishBatch: async () => {},
        close: async () => {},
      },
      healthReporter: {
        reportHealth: async (h) => {
          healthReports.push(h);
        },
      },
      clock,
      options: {
        failoverConfig: { ccxtConsecutiveFailuresThreshold: 1 },
      },
    });

    await orchestrator.start();

    // Emit two pairs on WS; let one go stale > 5 minutes while keeping BTC-USDT fresh
    wsCallback!({ ...makeTick('okx', 'ws_direct', clock.nowMs()), pair: 'ETH-USDT' });
    advance(301_000);
    wsCallback!(makeTick('okx', 'ws_direct', clock.nowMs()));
    await orchestrator.runHealthAndFailoverTick();
    expect(healthReports.at(-1)?.symbolCount).toBe(1);

    // Stall >15s -> ccxt_rest_fallback returns 0 ticks -> escalates immediately to direct_rest_fallback
    advance(16_000);
    await orchestrator.runHealthAndFailoverTick();
    expect(orchestrator.getExchangeState('okx')?.activeSource).toBe('direct_rest_fallback');

    await orchestrator.stop();
  });

  it('logs and survives publisher, health reporter, and volume refresh errors', async () => {
    const { clock } = createFakeClock(1_000);
    let wsCallback: ((tick: NormalizedTickEvent) => void) | null = null;

    const primary: MarketDataSourcePort = {
      exchange: 'binance',
      start: async (onTick) => {
        wsCallback = onTick;
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
      updateVolumeCache: () => {},
    };

    const directFallback: RestFallbackPort = {
      exchange: 'binance',
      fetchAllTickers: async () => {
        throw new Error('volume fetch failed');
      },
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [{ exchange: 'binance', primary, directFallback }],
      publisher: {
        publishTick: async () => {},
        publishBatch: async () => {
          throw new Error('redis down');
        },
        close: async () => {},
      },
      healthReporter: {
        reportHealth: async () => {
          throw new Error('health write failed');
        },
      },
      clock,
    });

    await orchestrator.start();
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    await expect(orchestrator.flushWsBatch()).resolves.toBeUndefined();
    await expect(orchestrator.runHealthAndFailoverTick()).resolves.toBeUndefined();
    await expect(orchestrator.refreshAllVolumes()).resolves.toBeUndefined();
    await orchestrator.stop();
  });

  it('logs sanitized error details for AggregateError, ETIMEDOUT cause, URL/secret redaction, cyclic cause, and truncation', async () => {
    const { clock } = createFakeClock(1_000);
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const primary: MarketDataSourcePort = {
      exchange: 'okx',
      start: async () => {},
      stop: async () => {},
      getLastTickAtMs: () => null,
      updateVolumeCache: () => {},
    };

    const volumeDebugCalls = () =>
      logger.debug.mock.calls.filter((c) => c[0] === 'Volume refresh failed');

    let call = 0;
    const directFallback: RestFallbackPort = {
      exchange: 'okx',
      fetchAllTickers: async () => {
        call += 1;
        if (call === 1) {
          throw new AggregateError(
            [
              Object.assign(new Error(''), { code: 'ECONNREFUSED' }),
              new Error('network unreachable'),
            ],
            '',
          );
        }
        if (call === 2) {
          throw new Error(
            'GET https://api.okx.com/api/v5/market/tickers?secret=topsecret123 failed Authorization: Bearer bearer-tok-456',
            {
              cause: Object.assign(new Error('timeout awaiting headers'), { code: 'ETIMEDOUT' }),
            },
          );
        }
        if (call === 3) {
          const cyclic = new Error('cyclic failure') as Error & { cause?: unknown };
          cyclic.cause = cyclic;
          throw cyclic;
        }
        throw new Error(`long failure ${'x'.repeat(300)}`);
      },
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [{ exchange: 'okx', primary, directFallback }],
      publisher: {
        publishTick: async () => {},
        publishBatch: async () => {},
        close: async () => {},
      },
      healthReporter: { reportHealth: async () => {} },
      clock,
      logger,
    });

    await orchestrator.start();
    // Deterministically wait for the initial background refreshAllVolumes() call to log
    await vi.waitFor(() => {
      expect(volumeDebugCalls()).toHaveLength(1);
    });
    await orchestrator.refreshAllVolumes(); // call 2: ETIMEDOUT + URL/secret + Bearer token
    await orchestrator.refreshAllVolumes(); // call 3: cyclic cause
    await orchestrator.refreshAllVolumes(); // call 4: long message truncation
    await orchestrator.stop();

    const calls = volumeDebugCalls();
    expect(calls).toHaveLength(4);
    expect(calls[0]?.[1]?.error).toContain('ECONNREFUSED');
    expect(calls[0]?.[1]?.error).toContain('network unreachable');

    const timeoutMsg = String(calls[1]?.[1]?.error);
    expect(timeoutMsg).toContain('ETIMEDOUT');
    expect(timeoutMsg).toContain('timeout awaiting headers');
    expect(timeoutMsg).toContain('[url]');
    expect(timeoutMsg).toContain('[REDACTED]');
    expect(timeoutMsg).not.toContain('https://');
    expect(timeoutMsg).not.toContain('topsecret123');
    expect(timeoutMsg).not.toContain('bearer-tok-456');

    const cyclicMsg = String(calls[2]?.[1]?.error);
    expect(cyclicMsg).toContain('cyclic failure');
    expect(cyclicMsg).toContain('[circular]');

    const longMsg = String(calls[3]?.[1]?.error);
    expect(longMsg.length).toBeLessThanOrEqual(200);
    expect(longMsg.endsWith('...')).toBe(true);
  });

  it('redacts URLs and secrets across primary start, WS batch, health report, REST fallback, and REST publish catch paths', async () => {
    const { clock, advance } = createFakeClock(1_000);
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const assertSanitized = (raw: unknown) => {
      const msg = String(raw);
      expect(msg).toContain('[url]');
      expect(msg).toContain('[REDACTED]');
      expect(msg).not.toContain('https://');
      expect(msg).not.toContain('secret-api-key');
      expect(msg).not.toContain('secret-bearer-token');
    };

    const makeSecretError = (label: string) =>
      new Error(
        `${label} GET https://api.exchange.example/v1/private?apiKey=secret-api-key Authorization: Bearer secret-bearer-token`,
      );

    // 1. start() primary error
    const failingPrimary: MarketDataSourcePort = {
      exchange: 'kraken',
      start: async () => {
        throw makeSecretError('primary start');
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
    };

    // Healthy exchange for paths 2–6
    let wsCallback: ((tick: NormalizedTickEvent) => void) | null = null;
    const primary: MarketDataSourcePort = {
      exchange: 'binance',
      start: async (onTick) => {
        wsCallback = onTick;
      },
      stop: async () => {},
      getLastTickAtMs: () => null,
      getWsState: () => 'disconnected',
    };

    let ccxtShouldFail = true;
    let directShouldFail = true;
    const ccxtFallback: RestFallbackPort = {
      exchange: 'binance',
      fetchAllTickers: async () => {
        if (ccxtShouldFail) {
          throw makeSecretError('ccxt fallback');
        }
        return {
          ticks: [makeTick('binance', 'ccxt_rest_fallback', clock.nowMs())],
          latencyMs: 20,
        };
      },
    };

    const directFallback: RestFallbackPort = {
      exchange: 'binance',
      fetchAllTickers: async () => {
        if (directShouldFail) {
          throw makeSecretError('direct fallback');
        }
        return {
          ticks: [makeTick('binance', 'direct_rest_fallback', clock.nowMs())],
          latencyMs: 30,
        };
      },
    };

    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [
        { exchange: 'kraken', primary: failingPrimary },
        { exchange: 'binance', primary, ccxtFallback, directFallback },
      ],
      publisher: {
        publishTick: async () => {},
        publishBatch: async () => {
          throw makeSecretError('publish batch');
        },
        close: async () => {},
      },
      healthReporter: {
        reportHealth: async () => {
          throw makeSecretError('health report');
        },
      },
      clock,
      logger,
      options: {
        checkIntervalMs: 60_000,
        volumeRefreshIntervalMs: 60_000,
        failoverConfig: {
          staleAfterMs: 15_000,
          downAfterMs: 30_000,
          ccxtConsecutiveFailuresThreshold: 1,
        },
      },
    });

    await orchestrator.start();

    // 2. flushWsBatch() publisher error
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    await orchestrator.flushWsBatch();

    // 3, 4, 5. runHealthAndFailoverTick(): CCXT fallback error, direct fallback error, health reporter error
    advance(16_000);
    await orchestrator.runHealthAndFailoverTick();

    // 6. REST tick publish error (both fallbacks return ticks, publisher throws)
    ccxtShouldFail = false;
    directShouldFail = false;
    advance(5_000);
    await orchestrator.runHealthAndFailoverTick();

    await orchestrator.stop();

    const primaryStartCall = logger.error.mock.calls.find(
      (c) => c[0] === 'Failed to start primary data source',
    );
    expect(primaryStartCall).toBeDefined();
    assertSanitized(primaryStartCall?.[1]?.error);

    const wsBatchCall = logger.warn.mock.calls.find(
      (c) => c[0] === 'Failed to publish primary tick batch',
    );
    expect(wsBatchCall).toBeDefined();
    assertSanitized(wsBatchCall?.[1]?.error);

    const healthCall = logger.warn.mock.calls.find(
      (c) => c[0] === 'Failed to report exchange health',
    );
    expect(healthCall).toBeDefined();
    assertSanitized(healthCall?.[1]?.error);

    const ccxtCall = logger.warn.mock.calls.find((c) => c[0] === 'CCXT REST fallback failed');
    expect(ccxtCall).toBeDefined();
    assertSanitized(ccxtCall?.[1]?.error);

    const directCall = logger.warn.mock.calls.find((c) => c[0] === 'Direct REST fallback failed');
    expect(directCall).toBeDefined();
    assertSanitized(directCall?.[1]?.error);

    const restPublishCall = logger.warn.mock.calls.find(
      (c) => c[0] === 'Failed to publish REST fallback ticks',
    );
    expect(restPublishCall).toBeDefined();
    assertSanitized(restPublishCall?.[1]?.error);
  });
});
