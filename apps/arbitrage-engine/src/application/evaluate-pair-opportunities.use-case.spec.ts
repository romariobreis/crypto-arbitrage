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
): NormalizedTickEvent {
  return {
    exchange,
    pair: 'ENS-USDT',
    bid,
    ask,
    bidQty: 100,
    askQty: 100,
    volume24hUsd: 500_000,
    source: 'ws_direct',
    timestampMs: nowMs,
  };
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

    const enrichDepth = new EnrichDepthUseCase(
      { getOrderBook: vi.fn().mockResolvedValue(null) },
      new VwapDepthCalculatorService(),
      {
        enabled: false,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 100,
        cacheTtlMs: 20_000,
        nowMs: () => nowMs,
        exchangeLimits: {},
      },
    );

    const useCase = new EvaluatePairOpportunitiesUseCase(
      marketReader,
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      enrichDepth,
      publisher,
      { debounceMs: 25, nowMs: () => nowMs },
    );

    useCase.schedulePair('ENS-USDT');
    useCase.schedulePair('ENS-USDT');
    useCase.schedulePair('ENS-USDT');

    await new Promise((r) => setTimeout(r, 60));

    expect(publishPairOpportunities).toHaveBeenCalledTimes(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);
    useCase.stop();
  });

  it('publishes empty array and clears active opportunities when spread disappears', async () => {
    const nowMs = 1_700_000_000_000;
    const getTicksForPair = vi
      .fn()
      .mockResolvedValueOnce([
        makeTick('okx', 9.95, 10.0, nowMs),
        makeTick('gateio', 10.5, 10.55, nowMs),
      ])
      .mockResolvedValueOnce([
        makeTick('okx', 10.0, 10.01, nowMs),
        makeTick('gateio', 10.0, 10.01, nowMs),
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
      new EnrichDepthUseCase(
        { getOrderBook: vi.fn().mockResolvedValue(null) },
        new VwapDepthCalculatorService(),
        {
          enabled: false,
          bandsUsd: [1000],
          topN: 5,
          timeoutMs: 100,
          cacheTtlMs: 20_000,
          nowMs: () => nowMs,
          exchangeLimits: {},
        },
      ),
      { publishPairOpportunities },
      { debounceMs: 25, nowMs: () => nowMs },
    );

    const first = await useCase.evaluatePairNow('ENS-USDT');
    expect(first).toHaveLength(1);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(1);

    const second = await useCase.evaluatePairNow('ENS-USDT');
    expect(second).toHaveLength(0);
    expect(useCase.getAllActiveOpportunities()).toHaveLength(0);
    expect(publishPairOpportunities).toHaveBeenLastCalledWith('ENS-USDT', []);

    useCase.schedulePair('ENS-USDT');
    useCase.stop();
  });
});
