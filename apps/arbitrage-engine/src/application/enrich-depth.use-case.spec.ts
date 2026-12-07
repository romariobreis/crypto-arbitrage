import { describe, expect, it, vi } from 'vitest';
import { type OpportunityEvent } from '@arb/contracts';
import { type OrderBookProviderPort } from '../domain/ports/orderbook-provider.port.js';
import { VwapDepthCalculatorService } from '../domain/vwap-depth-calculator.service.js';
import { EnrichDepthUseCase } from './enrich-depth.use-case.js';

function makeOpp(
  id: string,
  pair = 'ENS-USDT',
  grossSpreadPct = 4.0,
  executable = true,
  netProfitUsd = 35,
): OpportunityEvent {
  return {
    id,
    pair,
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 10,
    sellBid: 10.4,
    grossSpreadPct,
    netSpreadPct: 3.5,
    netProfitUsd,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 100000,
    liquiditySellUsd: 100000,
    executable,
    infeasibleReason: executable ? null : 'NO_COMMON_NETWORK',
    recommendedNetwork: executable ? 'ERC20' : null,
    compatibleNetworks: executable ? ['ERC20'] : [],
    estimatedFees: false,
    updatedAtMs: 1_700_000_000_000,
  };
}

describe('EnrichDepthUseCase', () => {
  it('deduplicates concurrent requests via singleflight, caches for 20s, and expires at exact boundary', async () => {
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
    expect(getOrderBook).toHaveBeenCalledTimes(2);
    expect(useCase.getCachedDepth(opp)).toEqual(res1.depth);

    // Within 20s TTL: served from cache
    now += 19_999;
    await useCase.enrichOne(opp);
    expect(getOrderBook).toHaveBeenCalledTimes(2);

    // Exact expiration boundary (now === expiresAtMs): refetches
    now += 1;
    expect(useCase.getCachedDepth(opp)).toBeUndefined();
    await useCase.enrichOne(opp);
    expect(getOrderBook).toHaveBeenCalledTimes(4);
  });

  it('prioritizes executable opportunities in enrichTopN and respects DEPTH_ENABLED=false', async () => {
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

    expect(disabledUseCase.getCachedDepth(makeOpp('1'))).toBeUndefined();
    const disabledResult = await disabledUseCase.enrichTopN([makeOpp('1')]);
    expect(disabledResult[0]?.depth).toBeUndefined();
    expect(getOrderBook).not.toHaveBeenCalled();

    const topNUseCase = new EnrichDepthUseCase({ getOrderBook }, new VwapDepthCalculatorService(), {
      enabled: true,
      bandsUsd: [1000],
      topN: 1,
      timeoutMs: 1500,
      cacheTtlMs: 20_000,
      nowMs: () => 1_700_000_000_000,
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    const nonExecHighSpread = makeOpp('1', 'BTC-USDT', 10, false, 90);
    const execLowerSpread = makeOpp('2', 'ENS-USDT', 3, true, 25);
    const enriched = await topNUseCase.enrichTopN([nonExecHighSpread, execLowerSpread]);

    expect(enriched.find((o) => o.id === '2')?.depth).toBeDefined();
    expect(enriched.find((o) => o.id === '1')?.depth).toBeUndefined();
  });

  it('serves stale cached depth on transient failure and bounds cache size', async () => {
    let now = 1_700_000_000_000;
    const getOrderBook = vi
      .fn()
      .mockResolvedValueOnce({
        exchange: 'okx',
        pair: 'ENS-USDT',
        asks: [[10, 500]],
        bids: [[10.4, 500]],
        fetchedAtMs: now,
      })
      .mockResolvedValueOnce({
        exchange: 'gateio',
        pair: 'ENS-USDT',
        asks: [[10, 500]],
        bids: [[10.4, 500]],
        fetchedAtMs: now,
      })
      .mockRejectedValue(new Error('transient error'));

    const useCase = new EnrichDepthUseCase({ getOrderBook }, new VwapDepthCalculatorService(), {
      enabled: true,
      bandsUsd: [1000],
      topN: 5,
      timeoutMs: 50,
      cacheTtlMs: 1_000,
      maxCacheEntries: 2,
      nowMs: () => now,
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    const opp = makeOpp('ENS-USDT:okx:gateio');
    const first = await useCase.enrichOne(opp);
    expect(first.depth).toBeDefined();

    // Expire cache, trigger error -> serves stale cached depth
    now += 2_000;
    const stale = await useCase.enrichOne(opp);
    expect(stale.depth).toEqual(first.depth);

    // Fill 3rd entry when maxCacheEntries=2 to exercise eviction & expired pruning
    const getBookOk = vi.fn().mockResolvedValue({
      exchange: 'okx',
      pair: 'BTC-USDT',
      asks: [[10, 500]],
      bids: [[10.4, 500]],
      fetchedAtMs: now,
    });
    const boundedUseCase = new EnrichDepthUseCase(
      { getOrderBook: getBookOk },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 100,
        cacheTtlMs: 20_000,
        maxCacheEntries: 2,
        nowMs: () => now,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );
    await boundedUseCase.enrichOne(makeOpp('BTC-USDT:okx:gateio', 'BTC-USDT'));
    await boundedUseCase.enrichOne(makeOpp('ETH-USDT:okx:gateio', 'ETH-USDT'));
    await boundedUseCase.enrichOne(makeOpp('SOL-USDT:okx:gateio', 'SOL-USDT'));
    expect(
      boundedUseCase.getCachedDepth(makeOpp('BTC-USDT:okx:gateio', 'BTC-USDT')),
    ).toBeUndefined();
    expect(boundedUseCase.getCachedDepth(makeOpp('SOL-USDT:okx:gateio', 'SOL-USDT'))).toBeDefined();

    // Timeout on cold entry returns undefined
    const coldTimeout = new EnrichDepthUseCase(
      {
        getOrderBook: vi.fn().mockImplementation(async () => {
          await new Promise((r) => setTimeout(r, 80));
          return null;
        }),
      },
      new VwapDepthCalculatorService(),
      {
        enabled: true,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 10,
        cacheTtlMs: 20_000,
        nowMs: () => now,
        exchangeLimits: { okx: 100, gateio: 100 },
      },
    );
    const coldRes = await coldTimeout.enrichOne(makeOpp('BTC-USDT:okx:gateio', 'BTC-USDT'));
    expect(coldRes.depth).toBeUndefined();
  });
});
