import { type DepthBandResult, type OpportunityEvent } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type OrderBookProviderPort } from '../domain/ports/orderbook-provider.port.js';
import { VwapDepthCalculatorService } from '../domain/vwap-depth-calculator.service.js';

export interface EnrichDepthConfig {
  enabled: boolean;
  bandsUsd: number[];
  topN: number;
  timeoutMs: number;
  cacheTtlMs: number;
  nowMs: () => number;
  exchangeLimits: Partial<Record<ExchangeId, number>>;
}

interface CachedDepth {
  depth: DepthBandResult[];
  expiresAtMs: number;
}

export class EnrichDepthUseCase {
  private readonly cache = new Map<string, CachedDepth>();
  private readonly inflight = new Map<string, Promise<DepthBandResult[] | undefined>>();

  constructor(
    private readonly orderBookProvider: OrderBookProviderPort,
    private readonly calculator: VwapDepthCalculatorService,
    private readonly config: EnrichDepthConfig,
  ) {}

  async enrichOne(opportunity: OpportunityEvent): Promise<OpportunityEvent> {
    if (!this.config.enabled || this.config.bandsUsd.length === 0) {
      return opportunity;
    }

    const depth = await this.computeWithBudget(opportunity);
    if (!depth) {
      return opportunity;
    }

    return {
      ...opportunity,
      depth,
    };
  }

  async enrichTopN(opportunities: OpportunityEvent[]): Promise<OpportunityEvent[]> {
    if (!this.config.enabled || this.config.topN <= 0 || opportunities.length === 0) {
      return opportunities;
    }

    const sortedIndices = opportunities
      .map((opp, index) => ({ index, grossSpreadPct: opp.grossSpreadPct }))
      .sort((a, b) => b.grossSpreadPct - a.grossSpreadPct)
      .slice(0, this.config.topN)
      .map((item) => item.index);

    const targetSet = new Set(sortedIndices);
    return Promise.all(
      opportunities.map((opp, index) => (targetSet.has(index) ? this.enrichOne(opp) : opp)),
    );
  }

  private async computeWithBudget(
    opportunity: OpportunityEvent,
  ): Promise<DepthBandResult[] | undefined> {
    const key = `${opportunity.pair}:${opportunity.buyExchange}:${opportunity.sellExchange}`;
    const cached = this.cache.get(key);
    const now = this.config.nowMs();
    if (cached && cached.expiresAtMs > now) {
      return cached.depth;
    }

    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.fetchAndCompute(opportunity, key).finally(() => {
        this.inflight.delete(key);
      });
      this.inflight.set(key, pending);
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), this.config.timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async fetchAndCompute(
    opportunity: OpportunityEvent,
    key: string,
  ): Promise<DepthBandResult[] | undefined> {
    try {
      const [buyBook, sellBook] = await Promise.all([
        this.orderBookProvider.getOrderBook(opportunity.buyExchange, opportunity.pair),
        this.orderBookProvider.getOrderBook(opportunity.sellExchange, opportunity.pair),
      ]);

      if (!buyBook || !sellBook) {
        return undefined;
      }

      const depth = this.calculator.calculate({
        buyExchange: opportunity.buyExchange,
        sellExchange: opportunity.sellExchange,
        asks: buyBook.asks,
        bids: sellBook.bids,
        bandsUsd: this.config.bandsUsd,
        exchangeLimits: this.config.exchangeLimits,
      });

      this.cache.set(key, {
        depth,
        expiresAtMs: this.config.nowMs() + this.config.cacheTtlMs,
      });

      return depth;
    } catch {
      return undefined;
    }
  }
}
