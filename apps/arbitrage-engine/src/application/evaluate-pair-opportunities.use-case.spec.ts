import { describe, expect, it, vi } from 'vitest';
import { type NormalizedTickEvent } from '@arb/contracts';
import { type MarketStateReaderPort } from '../domain/ports/market-state-reader.port.js';
import { type OpportunityPublisherPort } from '../domain/ports/opportunity-publisher.port.js';
import { ArbitrageCalculatorService } from '../domain/arbitrage-calculator.service.js';
import { RouteEvaluatorService } from '../domain/route-evaluator.service.js';
import { VwapDepthCalculatorService } from '../domain/vwap-depth-calculator.service.js';
import { EnrichDepthUseCase } from './enrich-depth.use-case.js';
import { EvaluatePairOpportunitiesUseCase } from './evaluate-pair-opportunities.use-case.js';

function makeTick(
  exchange: NormalizedTickEvent['exchange'],
  bid: number,
  ask: number,
  nowMs: number,
  pair = 'ENS-USDT',
): NormalizedTickEvent {
  return {
    exchange,
    pair,
    bid,
    ask,
    bidQty: 100,
    askQty: 100,
    volume24hUsd: 500_000,
    source: 'ws_direct',
    timestampMs: nowMs,
  };
}

function makeDisabledDepth(nowMs: () => number): EnrichDepthUseCase {
  return new EnrichDepthUseCase(
    { getOrderBook: vi.fn().mockResolvedValue(null) },
    new VwapDepthCalculatorService(),
    {
      enabled: false,
      bandsUsd: [1000],
      topN: 5,
      timeoutMs: 100,
      cacheTtlMs: 20_000,
      nowMs,
      exchangeLimits: {},
    },
  );
}

describe('EvaluatePairOpportunitiesUseCase', () => {
  it('coalesces burst ticks within debounce window and publishes computed opportunities', async () => {
    const nowMs = 1_700_000_000_000;
    const marketReader: MarketStateReaderPort = {
      getTicksForPair: vi
        .fn()
        .mockResolvedValue([
          makeTick('okx', 9.95, 10.0, nowMs),
          makeTick('gateio', 10.5, 10.55, nowMs),
        ]),
      getMetadata: vi.fn().mockResolvedValue(null),
    };
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);
    const publisher: OpportunityPublisherPort = { publishPairOpportunities };

    const useCase = new EvaluatePairOpportunitiesUseCase(
      marketReader,
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => nowMs),
      publisher,
      { debounceMs: 25, maxWaitMs: 100, nowMs: () => nowMs },
    );

    useCase.schedulePair('ENS-USDT');
    useCase.schedulePair('ENS-USDT');
    useCase.schedulePair('ENS-USDT');

    await new Promise((r) => setTimeout(r, 60));

    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    useCase.stop();
  });

  it('prevents debounce starvation via maxWaitMs on continuous tick streams', async () => {
    let now = 1_700_000_000_000;
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);
    const useCase = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi
          .fn()
          .mockImplementation(async () => [
            makeTick('okx', 9.95, 10.0, now),
            makeTick('gateio', 10.5, 10.55, now),
          ]),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 50, maxWaitMs: 80, nowMs: () => now },
    );

    useCase.schedulePair('ENS-USDT');
    now += 40;
    useCase.schedulePair('ENS-USDT');
    now += 40; // elapsed === 80ms === maxWaitMs -> fires immediately
    useCase.schedulePair('ENS-USDT');

    await new Promise((r) => setTimeout(r, 20));
    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);
    useCase.stop();
  });

  it('guards against concurrent evaluations via running + rerun coalescing', async () => {
    const now = 1_700_000_000_000;
    let calls = 0;
    const getTicksForPair = vi.fn().mockImplementation(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return [makeTick('okx', 9.95, 10.0, now), makeTick('gateio', 10.5, 10.55, now)];
    });
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 25, nowMs: () => now },
    );

    await Promise.all([
      useCase.evaluatePairNow('ENS-USDT'),
      useCase.evaluatePairNow('ENS-USDT'),
      useCase.evaluatePairNow('ENS-USDT'),
    ]);

    // 1 initial run + 1 coalesced rerun = 2 total (not 3 concurrent)
    expect(calls).toBe(2);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(2);
    useCase.stop();
  });

  it('publishes base opportunities immediately without waiting for slow depth enrichment, then republishes async', async () => {
    const now = 1_700_000_000_000;
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);
    const slowDepth = new EnrichDepthUseCase(
      {
        getOrderBook: vi.fn().mockImplementation(async (exchange) => {
          await new Promise((r) => setTimeout(r, 40));
          return {
            exchange,
            pair: 'ENS-USDT',
            asks: [[10, 500]],
            bids: [[10.5, 500]],
            fetchedAtMs: now,
          };
        }),
      },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 500,
        cacheTtlMs: 20_000,
        nowMs: () => now,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );

    const useCase = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi
          .fn()
          .mockResolvedValue([
            makeTick('okx', 9.95, 10.0, now),
            makeTick('gateio', 10.5, 10.55, now),
          ]),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      slowDepth,
      { publishPairOpportunities },
      { debounceMs: 25, nowMs: () => now },
    );

    const start = Date.now();
    const baseResult = await useCase.evaluatePairNow('ENS-USDT');
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(35);
    expect(baseResult[0]?.depth).toBeUndefined();
    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);

    await new Promise((r) => setTimeout(r, 70));
    expect(publishPairOpportunities).toHaveBeenCalledTimes(2);
    expect(useCase.getAllActiveOpportunities()[0]?.depth).toBeDefined();
    useCase.stop();
  });

  it('catches reader/publisher errors without unhandled rejections and preserves existing opportunities', async () => {
    const now = 1_700_000_000_000;
    const onError = vi.fn();
    const getTicksForPair = vi
      .fn()
      .mockResolvedValueOnce([
        makeTick('okx', 9.95, 10.0, now),
        makeTick('gateio', 10.5, 10.55, now),
      ])
      .mockRejectedValueOnce(new Error('redis timeout'));

    const publishPairOpportunities = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('publish failed'));

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now, onError },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);

    // Reader error preserves opportunities instead of wiping them
    await useCase.evaluatePairNow('ENS-USDT');
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);

    // Scheduled evaluation with publisher failure does not crash
    getTicksForPair.mockResolvedValueOnce([
      makeTick('okx', 9.95, 10.0, now),
      makeTick('gateio', 10.5, 10.55, now),
    ]);
    useCase.schedulePair('ENS-USDT');
    await new Promise((r) => setTimeout(r, 30));
    expect(onError).toHaveBeenCalledTimes(2);

    // Async enrichTopN rejection is caught by onError
    const failingEnrich = makeDisabledDepth(() => now);
    vi.spyOn(failingEnrich, 'enrichTopN').mockRejectedValueOnce(new Error('enrich boom'));
    const useCase2 = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi
          .fn()
          .mockResolvedValue([
            makeTick('okx', 9.95, 10.0, now),
            makeTick('gateio', 10.5, 10.55, now),
          ]),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      failingEnrich,
      { publishPairOpportunities: vi.fn().mockResolvedValue(undefined) },
      { debounceMs: 10, nowMs: () => now, onError },
    );
    await useCase2.evaluatePairNow('ENS-USDT');
    await new Promise((r) => setTimeout(r, 20));
    expect(onError).toHaveBeenCalledTimes(3);

    // Async enrichTopN returning unchanged (no book) skips second publish
    const pubUnchanged = vi.fn().mockResolvedValue(undefined);
    const emptyDepth = new EnrichDepthUseCase(
      { getOrderBook: vi.fn().mockResolvedValue(null) },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 100,
        cacheTtlMs: 20_000,
        nowMs: () => now,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );
    const useCase3 = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi
          .fn()
          .mockResolvedValue([
            makeTick('okx', 9.95, 10.0, now),
            makeTick('gateio', 10.5, 10.55, now),
          ]),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      emptyDepth,
      { publishPairOpportunities: pubUnchanged },
      { debounceMs: 10, nowMs: () => now },
    );
    await useCase3.evaluatePairNow('ENS-USDT');
    await new Promise((r) => setTimeout(r, 20));
    expect(pubUnchanged).toHaveBeenCalledTimes(1);

    useCase.stop();
    useCase2.stop();
    useCase3.stop();
  });

  it('sweepStalePairs evicts pairs exceeding maxAgeMs and publishes empty array for removal', async () => {
    let now = 1_700_000_000_000;
    const staleTickTime = now;
    const getTicksForPair = vi
      .fn()
      .mockImplementation(async () => [
        makeTick('okx', 9.95, 10.0, staleTickTime),
        makeTick('gateio', 10.5, 10.55, staleTickTime),
      ]);
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);

    // Advance beyond default 45_000ms maxAgeMs (and beyond RouteEvaluator maxStalenessMs)
    now += 60_000;

    const swept = await useCase.sweepStalePairs();
    expect(swept).toBe(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(0);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(2);
    expect(publishPairOpportunities).toHaveBeenLastCalledWith('ENS-USDT', []);

    useCase.stop();
    expect(await useCase.sweepStalePairs()).toBe(0);
  });

  it('sweepStalePairs leaves fresh pairs within maxAgeMs untouched', async () => {
    let now = 1_700_000_000_000;
    const getTicksForPair = vi
      .fn()
      .mockImplementation(async () => [
        makeTick('okx', 9.95, 10.0, now),
        makeTick('gateio', 10.5, 10.55, now),
      ]);
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);

    // Exactly at maxAgeMs boundary -> still fresh (not > maxAgeMs)
    now += 45_000;

    const swept = await useCase.sweepStalePairs();
    expect(swept).toBe(0);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);

    useCase.stop();
  });

  it('keeps stale pair on transient publish failure and retries eviction on next sweep', async () => {
    let now = 1_700_000_000_000;
    const staleTickTime = now;
    const onError = vi.fn();
    const getTicksForPair = vi
      .fn()
      .mockImplementation(async () => [
        makeTick('okx', 9.95, 10.0, staleTickTime),
        makeTick('gateio', 10.5, 10.55, staleTickTime),
      ]);
    const publishPairOpportunities = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('transient redis write failure'))
      .mockResolvedValueOnce(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now, onError },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);

    now += 60_000;
    expect(await useCase.sweepStalePairs()).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);

    expect(await useCase.sweepStalePairs()).toBe(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(0);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(3);
    expect(publishPairOpportunities).toHaveBeenLastCalledWith('ENS-USDT', []);

    useCase.stop();
  });

  it('updates stale opportunity instead of evicting when fresh ticks are available', async () => {
    let now = 1_700_000_000_000;
    let tickTime = now;
    const getTicksForPair = vi
      .fn()
      .mockImplementation(async () => [
        makeTick('okx', 9.95, 10.0, tickTime),
        makeTick('gateio', 10.5, 10.55, tickTime),
      ]);
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    now += 60_000;
    tickTime = now;

    expect(await useCase.sweepStalePairs()).toBe(1);
    const active = useCase.getAllActiveOpportunities();
    expect(active).toHaveLength(1);
    expect(active[0]?.updatedAtMs).toBe(now);
    expect(publishPairOpportunities).toHaveBeenCalledTimes(2);

    useCase.stop();
  });

  it('sweeps only stale pairs when mixed with fresh pairs', async () => {
    let now = 1_700_000_000_000;
    const start = now;
    const getTicksForPair = vi.fn().mockImplementation(async (pair: string) => {
      const ts = pair === 'STALE-USDT' ? start : now;
      return [makeTick('okx', 9.95, 10.0, ts, pair), makeTick('gateio', 10.5, 10.55, ts, pair)];
    });
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('STALE-USDT');
    now += 30_000;
    await useCase.evaluatePairNow('FRESH-USDT');
    now += 30_000; // STALE-USDT age=60_000, FRESH-USDT age=30_000

    expect(await useCase.sweepStalePairs()).toBe(1);
    const active = useCase.getAllActiveOpportunities();
    expect(active).toHaveLength(1);
    expect(active[0]?.pair).toBe('FRESH-USDT');
    expect(publishPairOpportunities).toHaveBeenLastCalledWith('STALE-USDT', []);

    useCase.stop();
  });

  it('prevents overlapping sweepStalePairs executions via reentrancy guard', async () => {
    let now = 1_700_000_000_000;
    const start = now;
    let releaseSweep!: () => void;
    let blockNext = false;
    const getTicksForPair = vi.fn().mockImplementation(async () => {
      if (blockNext) {
        await new Promise<void>((resolve) => {
          releaseSweep = resolve;
        });
      }
      return [makeTick('okx', 9.95, 10.0, start), makeTick('gateio', 10.5, 10.55, start)];
    });

    const useCase = new EvaluatePairOpportunitiesUseCase(
      { getTicksForPair, getMetadata: vi.fn().mockResolvedValue(null) },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities: vi.fn().mockResolvedValue(undefined) },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('ENS-USDT');
    now += 60_000;
    blockNext = true;

    const firstSweep = useCase.sweepStalePairs();
    const overlappingSweep = await useCase.sweepStalePairs();
    expect(overlappingSweep).toBe(0);

    releaseSweep();
    expect(await firstSweep).toBe(1);

    useCase.stop();
  });

  it('stops sweeping remaining stale pairs when stop() is called mid-sweep', async () => {
    let now = 1_700_000_000_000;
    const start = now;
    const evaluated: string[] = [];
    let stopOnSweep = false;
    const useCase = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi.fn().mockImplementation(async (pair: string) => {
          if (stopOnSweep) {
            evaluated.push(pair);
            useCase.stop();
          }
          return [
            makeTick('okx', 9.95, 10.0, start, pair),
            makeTick('gateio', 10.5, 10.55, start, pair),
          ];
        }),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities: vi.fn().mockResolvedValue(undefined) },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('AAA-USDT');
    await useCase.evaluatePairNow('BBB-USDT');
    now += 60_000;
    stopOnSweep = true;

    const swept = await useCase.sweepStalePairs();
    expect(swept).toBe(1);
    expect(evaluated).toEqual(['AAA-USDT']);
  });

  it('continues sweeping remaining stale pairs when reader throws on one pair', async () => {
    let now = 1_700_000_000_000;
    const start = now;
    const onError = vi.fn();
    let failFirst = false;
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi.fn().mockImplementation(async (pair: string) => {
          if (failFirst && pair === 'AAA-USDT') {
            throw new Error('reader down');
          }
          return [
            makeTick('okx', 9.95, 10.0, start, pair),
            makeTick('gateio', 10.5, 10.55, start, pair),
          ];
        }),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now, onError },
    );

    await useCase.evaluatePairNow('AAA-USDT');
    await useCase.evaluatePairNow('BBB-USDT');
    now += 60_000;
    failFirst = true;

    expect(await useCase.sweepStalePairs()).toBe(2);
    expect(onError).toHaveBeenCalledTimes(1);
    const active = useCase.getAllActiveOpportunities();
    expect(active).toHaveLength(1);
    expect(active[0]?.pair).toBe('AAA-USDT');
    expect(publishPairOpportunities).toHaveBeenLastCalledWith('BBB-USDT', []);

    useCase.stop();
  });

  it('skips re-evaluating stale pair refreshed while awaiting earlier pair in sweep and treats NaN updatedAtMs as stale', async () => {
    let now = 1_700_000_000_000;
    const start = now;
    let triggerRefresh = false;
    const publishPairOpportunities = vi.fn().mockResolvedValue(undefined);

    const useCase = new EvaluatePairOpportunitiesUseCase(
      {
        getTicksForPair: vi.fn().mockImplementation(async (pair: string) => {
          const ts = triggerRefresh && pair === 'BBB-USDT' ? now : start;
          return [makeTick('okx', 9.95, 10.0, ts, pair), makeTick('gateio', 10.5, 10.55, ts, pair)];
        }),
        getMetadata: vi.fn().mockResolvedValue(null),
      },
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      makeDisabledDepth(() => now),
      { publishPairOpportunities },
      { debounceMs: 10, nowMs: () => now },
    );

    await useCase.evaluatePairNow('AAA-USDT');
    await useCase.evaluatePairNow('BBB-USDT');
    now += 60_000;

    // Simulate BBB-USDT getting refreshed while AAA-USDT is being evaluated
    triggerRefresh = true;
    const origEval = useCase.evaluatePairNow.bind(useCase);
    const evalSpy = vi.spyOn(useCase, 'evaluatePairNow').mockImplementation(async (pair) => {
      const result = await origEval(pair);
      if (pair === 'AAA-USDT') {
        await origEval('BBB-USDT');
      }
      return result;
    });

    const swept = await useCase.sweepStalePairs();
    expect(swept).toBe(1);
    expect(evalSpy).toHaveBeenCalledTimes(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    expect(useCase.getAllActiveOpportunities()[0]?.pair).toBe('BBB-USDT');

    evalSpy.mockRestore();

    // Force non-finite updatedAtMs -> treated as stale and evicted
    const active = useCase.getAllActiveOpportunities();
    active[0]!.updatedAtMs = Number.NaN;
    triggerRefresh = false;
    expect(await useCase.sweepStalePairs()).toBe(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(0);

    useCase.stop();
  });
});
