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

    // 1. Primary WS tick -> healthy
    wsCallback!(makeTick('binance', 'ws_direct', clock.nowMs()));
    await orchestrator.runHealthAndFailoverTick();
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
      publisher: { publishTick: async () => {}, close: async () => {} },
      healthReporter: { reportHealth: async () => {} },
      logger,
    });

    await expect(orchestrator.start()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(orchestrator.getExchangeState('binance')).not.toBeNull();
    expect(orchestrator.getExchangeState('unknown' as never)).toBeNull();
    await orchestrator.stop();
  });
});
