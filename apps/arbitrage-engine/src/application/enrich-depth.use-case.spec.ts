import { describe, expect, it, vi } from 'vitest';
import { type OpportunityEvent } from '@arb/contracts';
import { type OrderBookProviderPort } from '../domain/ports/orderbook-provider.port.js';
import { VwapDepthCalculatorService } from '../domain/vwap-depth-calculator.service.js';
import { EnrichDepthUseCase } from './enrich-depth.use-case.js';

function makeOpp(id: string, pair = 'ENS-USDT', grossSpreadPct = 4.0): OpportunityEvent {
  return {
    id,
    pair,
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 10,
    sellBid: 10.4,
    grossSpreadPct,
    netSpreadPct: 3.5,
    netProfitUsd: 35,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 100000,
    liquiditySellUsd: 100000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ERC20',
    compatibleNetworks: ['ERC20'],
    estimatedFees: false,
    updatedAtMs: 1_700_000_000_000,
  };
}

describe('EnrichDepthUseCase', () => {
  it('deduplicates concurrent requests via singleflight and caches depth for 20s', async () => {
    let now = 1_700_000_000_000;
    const getOrderBook = vi.fn().mockImplementation(async (exchange) => {
      await new Promise((r) => setTimeout(r, 15));
      return {
        exchange,
        pair: 'ENS-USDT',
        asks: [[10, 500]],
        bids: [[10.4, 500]],
        fetchedAtMs: now,
      };
    });
    const provider: OrderBookProviderPort = { getOrderBook };
    const useCase = new EnrichDepthUseCase(provider, new VwapDepthCalculatorService(), {
      enabled: true,
      bandsUsd: [1000, 5000],
      topN: 5,
      timeoutMs: 1500,
      cacheTtlMs: 20_000,
      nowMs: () => now,
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    const opp = makeOpp('ENS-USDT:okx:gateio');
    const [res1, res2] = await Promise.all([useCase.enrichOne(opp), useCase.enrichOne(opp)]);

    expect(res1.depth).toHaveLength(2);
    expect(res2.depth).toEqual(res1.depth);
    // Singleflight: only 1 buy book + 1 sell book fetched
    expect(getOrderBook).toHaveBeenCalledTimes(2);

    // Within 20s TTL: served from cache
    now += 10_000;
    await useCase.enrichOne(opp);
    expect(getOrderBook).toHaveBeenCalledTimes(2);

    // After 20s TTL: refetches
    now += 15_000;
    await useCase.enrichOne(opp);
    expect(getOrderBook).toHaveBeenCalledTimes(4);
  });

  it('respects DEPTH_ENABLED=false kill switch and DEPTH_TOP_N cutoff', async () => {
    const getOrderBook = vi.fn().mockResolvedValue({
      exchange: 'okx',
      pair: 'ENS-USDT',
      asks: [[10, 500]],
      bids: [[10.4, 500]],
      fetchedAtMs: 1_700_000_000_000,
    });

    const disabledUseCase = new EnrichDepthUseCase(
      { getOrderBook },
      new VwapDepthCalculatorService(),
      {
        enabled: false,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 1500,
        cacheTtlMs: 20_000,
        nowMs: () => 1_700_000_000_000,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );

    const disabledResult = await disabledUseCase.enrichTopN([makeOpp('1')]);
    expect(disabledResult[0]?.depth).toBeUndefined();
    expect(getOrderBook).not.toHaveBeenCalled();

    const topNUseCase = new EnrichDepthUseCase(
      { getOrderBook },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 1,
        timeoutMs: 1500,
        cacheTtlMs: 20_000,
        nowMs: () => 1_700_000_000_000,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );

    const opps = [makeOpp('1', 'ENS-USDT', 2), makeOpp('2', 'BTC-USDT', 5)];
    const enriched = await topNUseCase.enrichTopN(opps);
    // Highest grossSpreadPct ('2') is enriched, '1' is omitted
    const opp2 = enriched.find((o) => o.id === '2');
    const opp1 = enriched.find((o) => o.id === '1');
    expect(opp2?.depth).toBeDefined();
    expect(opp1?.depth).toBeUndefined();
  });

  it('is non-fatal when orderbook fetch times out or throws', async () => {
    const provider: OrderBookProviderPort = {
      getOrderBook: vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 100));
        return null;
      }),
    };

    const useCase = new EnrichDepthUseCase(provider, new VwapDepthCalculatorService(), {
      enabled: true,
      bandsUsd: [1000],
      topN: 5,
      timeoutMs: 10,
      cacheTtlMs: 20_000,
      nowMs: () => 1_700_000_000_000,
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    const opp = makeOpp('ENS-USDT:okx:gateio');
    const res = await useCase.enrichOne(opp);
    expect(res.depth).toBeUndefined();

    const throwingUseCase = new EnrichDepthUseCase(
      { getOrderBook: vi.fn().mockRejectedValue(new Error('network down')) },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 1500,
        cacheTtlMs: 20_000,
        nowMs: () => 1_700_000_000_000,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );
    const resThrow = await throwingUseCase.enrichOne(opp);
    expect(resThrow.depth).toBeUndefined();
  });
});
