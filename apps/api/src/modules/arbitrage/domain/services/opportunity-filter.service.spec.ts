import { describe, expect, it } from 'vitest';
import { type OpportunityEvent } from '@arb/contracts';
import { OpportunityFilterService } from './opportunity-filter.service.js';

function makeOpp(overrides: Partial<OpportunityEvent> = {}): OpportunityEvent {
  return {
    id: 'ENS-USDT:okx:gateio',
    pair: 'ENS-USDT',
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 2.877,
    sellBid: 3.0315,
    grossSpreadPct: 5.37,
    netSpreadPct: 5.16,
    netProfitUsd: 51.6,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 633300,
    liquiditySellUsd: 1910000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ERC20',
    compatibleNetworks: ['ERC20'],
    estimatedFees: false,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe('OpportunityFilterService', () => {
  const service = new OpportunityFilterService();

  it('filters by disabledRoutes, search, spreadMin, volumeMin, networkMatch, and favorites', () => {
    const opp1 = makeOpp();
    const opp2 = makeOpp({
      id: 'BTC-USDT:binance:bybit',
      pair: 'BTC-USDT',
      buyExchange: 'binance',
      sellExchange: 'bybit',
      grossSpreadPct: 1.5,
      netSpreadPct: 1.2,
      netProfitUsd: 12,
      liquidityBuyUsd: 100_000,
      liquiditySellUsd: 200_000,
      executable: false,
      infeasibleReason: 'NO_COMMON_NETWORK',
    });

    const res = service.filterAndSummarize([opp1, opp2], {
      disabledRoutes: ['binance:bybit'],
      search: 'ens',
      spreadMin: 3,
      volumeMin: 500_000,
      networkMatch: true,
      onlyFavorites: true,
      favoritePairs: ['ENS-USDT:okx:gateio'],
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.id).toBe('ENS-USDT:okx:gateio');
    expect(res.kpis).toEqual({
      totalOpportunities: 1,
      netProfitableCount: 1,
      bestSpread: 5.37,
      totalLiquidityUsd: 633300,
      activeRoutes: 89,
      totalRoutes: 90,
    });
  });

  it('supports sorting by all fields in asc and desc order', () => {
    const a = makeOpp({
      id: 'A:okx:gateio',
      grossSpreadPct: 2,
      netSpreadPct: 1,
      netProfitUsd: 10,
      liquidityBuyUsd: 500,
      liquiditySellUsd: 600,
      updatedAtMs: 100,
    });
    const b = makeOpp({
      id: 'B:okx:gateio',
      grossSpreadPct: 5,
      netSpreadPct: 4,
      netProfitUsd: 40,
      liquidityBuyUsd: 200,
      liquiditySellUsd: 300,
      updatedAtMs: 200,
    });

    expect(
      service.filterAndSummarize([a, b], { sortBy: 'liquidity', sortDir: 'asc' }).items[0]?.id,
    ).toBe('B:okx:gateio');
    expect(
      service.filterAndSummarize([a, b], { sortBy: 'grossSpreadPct', sortDir: 'desc' }).items[0]
        ?.id,
    ).toBe('B:okx:gateio');
    expect(
      service.filterAndSummarize([a, b], { sortBy: 'netProfitUsd', sortDir: 'asc' }).items[0]?.id,
    ).toBe('A:okx:gateio');
    expect(
      service.filterAndSummarize([a, b], { sortBy: 'updatedAtMs', sortDir: 'desc' }).items[0]?.id,
    ).toBe('B:okx:gateio');
  });

  it('handles null liquidities and negative filter branches cleanly', () => {
    const nullBoth = makeOpp({
      id: 'N1:okx:gateio',
      pair: 'BTC-USDT',
      liquidityBuyUsd: null,
      liquiditySellUsd: null,
      grossSpreadPct: 1,
      netSpreadPct: 0.5,
      netProfitUsd: -2,
      executable: false,
    });
    const nullBuy = makeOpp({
      id: 'N2:okx:gateio',
      pair: 'ETH-USDT',
      liquidityBuyUsd: null,
      liquiditySellUsd: 300,
    });
    const nullSell = makeOpp({
      id: 'N3:okx:gateio',
      pair: 'SOL-USDT',
      liquidityBuyUsd: 400,
      liquiditySellUsd: null,
    });

    expect(service.filterAndSummarize([nullBoth], { search: 'MISSING' }).items).toHaveLength(0);
    expect(service.filterAndSummarize([nullBoth], { spreadMin: 2 }).items).toHaveLength(0);
    expect(service.filterAndSummarize([nullBoth], { volumeMin: 100 }).items).toHaveLength(0);
    expect(service.filterAndSummarize([nullBoth], { networkMatch: true }).items).toHaveLength(0);
    expect(
      service.filterAndSummarize([nullBoth], {
        onlyFavorites: true,
        favoritePairs: ['ETH-USDT:okx:gateio'],
      }).items,
    ).toHaveLength(0);

    const summary = service.filterAndSummarize([nullBoth, nullBuy, nullSell], {});
    expect(summary.kpis.totalLiquidityUsd).toBe(700);
    expect(summary.kpis.netProfitableCount).toBe(2);
    expect(service.filterAndSummarize([], {}).kpis.bestSpread).toBe(0);
  });

  it('filters only the favorited opportunity ID when multiple routes share the same pair', () => {
    const opp1 = makeOpp({
      id: 'ENS-USDT:okx:gateio',
      pair: 'ENS-USDT',
      buyExchange: 'okx',
      sellExchange: 'gateio',
    });
    const opp2 = makeOpp({
      id: 'ENS-USDT:binance:bybit',
      pair: 'ENS-USDT',
      buyExchange: 'binance',
      sellExchange: 'bybit',
    });

    const res = service.filterAndSummarize([opp1, opp2], {
      onlyFavorites: true,
      favoritePairs: ['ENS-USDT:okx:gateio'],
    });

    expect(res.items.map((item) => item.id)).toEqual(['ENS-USDT:okx:gateio']);

    const caseInsensitive = service.filterAndSummarize([opp1, opp2], {
      onlyFavorites: true,
      favoritePairs: ['ens-usdt:okx:gateio'],
    });
    expect(caseInsensitive.items.map((item) => item.id)).toEqual(['ENS-USDT:okx:gateio']);

    const legacyBarePair = service.filterAndSummarize([opp1, opp2], {
      onlyFavorites: true,
      favoritePairs: ['ENS-USDT'],
    });
    expect(legacyBarePair.items).toHaveLength(0);
  });

  it('keeps boundary equality for spreadMin and volumeMin and excludes non-executable from netProfitableCount', () => {
    const exactBoundary = makeOpp({
      id: 'BOUND:okx:gateio',
      netSpreadPct: 2.5,
      liquidityBuyUsd: 1000,
      liquiditySellUsd: 2000,
      netProfitUsd: 25,
      executable: true,
    });
    const profitableNotExecutable = makeOpp({
      id: 'NOEXEC:okx:gateio',
      netSpreadPct: 3.0,
      liquidityBuyUsd: 1000,
      liquiditySellUsd: 1000,
      netProfitUsd: 30,
      executable: false,
      infeasibleReason: 'WITHDRAW_SUSPENDED',
    });

    const res = service.filterAndSummarize([exactBoundary, profitableNotExecutable], {
      spreadMin: 2.5,
      volumeMin: 1000,
      disabledRoutes: ['a:b', 'binance:binance', 'okx:okx'],
    });

    expect(res.items.map((i) => i.id)).toEqual(['NOEXEC:okx:gateio', 'BOUND:okx:gateio']);
    expect(res.kpis.netProfitableCount).toBe(1);
    expect(res.kpis.activeRoutes).toBe(90);
  });

  it('breaks sort ties deterministically by id', () => {
    const b = makeOpp({ id: 'Z-ID:okx:gateio', netSpreadPct: 5 });
    const a = makeOpp({ id: 'A-ID:okx:gateio', netSpreadPct: 5 });

    const res = service.filterAndSummarize([b, a], {
      sortBy: 'netSpreadPct',
      sortDir: 'desc',
    });

    expect(res.items.map((i) => i.id)).toEqual(['A-ID:okx:gateio', 'Z-ID:okx:gateio']);
  });
});
