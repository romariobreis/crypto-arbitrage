import { type OpportunityEvent } from '@arb/contracts';
import { EXCHANGE_IDS } from '@arb/domain';

export type OpportunitySortBy =
  'netSpreadPct' | 'grossSpreadPct' | 'netProfitUsd' | 'liquidity' | 'updatedAtMs';

export type SortDirection = 'asc' | 'desc';

export interface OpportunityFilterInput {
  disabledRoutes?: string[];
  search?: string;
  spreadMin?: number;
  volumeMin?: number;
  networkMatch?: boolean;
  onlyFavorites?: boolean;
  favoritePairs?: string[];
  sortBy?: OpportunitySortBy;
  sortDir?: SortDirection;
}

export interface ArbitrageKpiSummary {
  totalOpportunities: number;
  netProfitableCount: number;
  bestSpread: number;
  totalLiquidityUsd: number;
  activeRoutes: number;
  totalRoutes: number;
}

const TOTAL_DIRECTED_ROUTES = EXCHANGE_IDS.length * (EXCHANGE_IDS.length - 1); // 90

export class OpportunityFilterService {
  filterAndSummarize(
    opportunities: readonly OpportunityEvent[],
    filter: OpportunityFilterInput,
  ): { items: OpportunityEvent[]; kpis: ArbitrageKpiSummary } {
    const disabledSet = new Set(filter.disabledRoutes ?? []);
    const favoriteSet = new Set((filter.favoritePairs ?? []).map((p) => p.toUpperCase()));
    const searchUpper = filter.search?.trim().toUpperCase();

    const filtered = opportunities.filter((opp) => {
      const routeKey = `${opp.buyExchange}:${opp.sellExchange}`;
      if (disabledSet.has(routeKey)) return false;

      if (searchUpper && !opp.pair.toUpperCase().includes(searchUpper)) {
        return false;
      }

      if (filter.spreadMin !== undefined && opp.netSpreadPct < filter.spreadMin) {
        return false;
      }

      if (filter.volumeMin !== undefined) {
        const minSide = this.getMinSideLiquidity(opp);
        if (minSide < filter.volumeMin) return false;
      }

      if (filter.networkMatch && !opp.executable) {
        return false;
      }

      if (
        filter.onlyFavorites &&
        !favoriteSet.has(opp.id.toUpperCase()) &&
        !favoriteSet.has(opp.pair.toUpperCase())
      ) {
        return false;
      }

      return true;
    });

    const sortBy = filter.sortBy ?? 'netSpreadPct';
    const sortDir = filter.sortDir ?? 'desc';
    const factor = sortDir === 'asc' ? 1 : -1;

    const sorted = [...filtered].sort((a, b) => {
      const valA = this.getSortValue(a, sortBy);
      const valB = this.getSortValue(b, sortBy);
      const diff = (valA - valB) * factor;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    const validDisabledCount = [...disabledSet].filter((key) => {
      const [buy, sell] = key.split(':');
      return (
        buy !== undefined &&
        sell !== undefined &&
        buy !== sell &&
        (EXCHANGE_IDS as readonly string[]).includes(buy) &&
        (EXCHANGE_IDS as readonly string[]).includes(sell)
      );
    }).length;

    const netProfitableCount = sorted.filter((o) => o.netProfitUsd > 0 && o.executable).length;
    const bestSpread =
      sorted.length > 0
        ? sorted.reduce(
            (max, o) => (o.grossSpreadPct > max ? o.grossSpreadPct : max),
            sorted[0]!.grossSpreadPct,
          )
        : 0;
    const totalLiquidityUsd = sorted.reduce((sum, o) => sum + this.getMinSideLiquidity(o), 0);

    return {
      items: sorted,
      kpis: {
        totalOpportunities: sorted.length,
        netProfitableCount,
        bestSpread,
        totalLiquidityUsd,
        activeRoutes: Math.max(0, TOTAL_DIRECTED_ROUTES - validDisabledCount),
        totalRoutes: TOTAL_DIRECTED_ROUTES,
      },
    };
  }

  private getMinSideLiquidity(opp: OpportunityEvent): number {
    const buy = opp.liquidityBuyUsd ?? 0;
    const sell = opp.liquiditySellUsd ?? 0;
    if (opp.liquidityBuyUsd === null && opp.liquiditySellUsd === null) return 0;
    if (opp.liquidityBuyUsd === null) return sell;
    if (opp.liquiditySellUsd === null) return buy;
    return Math.min(buy, sell);
  }

  private getSortValue(opp: OpportunityEvent, sortBy: OpportunitySortBy): number {
    switch (sortBy) {
      case 'grossSpreadPct':
        return opp.grossSpreadPct;
      case 'netProfitUsd':
        return opp.netProfitUsd;
      case 'liquidity':
        return this.getMinSideLiquidity(opp);
      case 'updatedAtMs':
        return opp.updatedAtMs;
      case 'netSpreadPct':
      default:
        return opp.netSpreadPct;
    }
  }
}
