import { type OpportunityEvent } from '@arb/contracts';
import { parseNormalizedPair } from '@arb/domain';
import { type MarketStateReaderPort } from '../domain/ports/market-state-reader.port.js';
import { type OpportunityPublisherPort } from '../domain/ports/opportunity-publisher.port.js';
import { ArbitrageCalculatorService } from '../domain/arbitrage-calculator.service.js';
import { RouteEvaluatorService } from '../domain/route-evaluator.service.js';
import { EnrichDepthUseCase } from './enrich-depth.use-case.js';

export interface EvaluatePairConfig {
  debounceMs: number;
  nowMs: () => number;
}

export class EvaluatePairOpportunitiesUseCase {
  private readonly pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly latestOpportunitiesByPair = new Map<string, OpportunityEvent[]>();

  constructor(
    private readonly marketReader: MarketStateReaderPort,
    private readonly routeEvaluator: RouteEvaluatorService,
    private readonly calculator: ArbitrageCalculatorService,
    private readonly enrichDepth: EnrichDepthUseCase,
    private readonly publisher: OpportunityPublisherPort,
    private readonly config: EvaluatePairConfig,
  ) {}

  schedulePair(pair: string): void {
    const existing = this.pendingTimers.get(pair);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this.pendingTimers.delete(pair);
      void this.evaluatePairNow(pair);
    }, this.config.debounceMs);

    this.pendingTimers.set(pair, timer);
  }

  async evaluatePairNow(pair: string): Promise<OpportunityEvent[]> {
    const nowMs = this.config.nowMs();
    const ticks = await this.marketReader.getTicksForPair(pair);
    const candidates = this.routeEvaluator.evaluate(pair, ticks, nowMs);

    if (candidates.length === 0) {
      this.latestOpportunitiesByPair.delete(pair);
      await this.publisher.publishPairOpportunities(pair, []);
      return [];
    }

    const { base } = parseNormalizedPair(pair);
    const exchanges = new Set(candidates.flatMap((c) => [c.buyTick.exchange, c.sellTick.exchange]));
    const metaEntries = await Promise.all(
      [...exchanges].map(
        async (ex) => [ex, await this.marketReader.getMetadata(ex, base)] as const,
      ),
    );
    const metaMap = new Map(metaEntries);

    const rawOpportunities = candidates.map((candidate) =>
      this.calculator.calculate({
        pair,
        buyTick: candidate.buyTick,
        sellTick: candidate.sellTick,
        buyMeta: metaMap.get(candidate.buyTick.exchange) ?? null,
        sellMeta: metaMap.get(candidate.sellTick.exchange) ?? null,
        updatedAtMs: nowMs,
      }),
    );

    const enriched = await this.enrichDepth.enrichTopN(rawOpportunities);
    this.latestOpportunitiesByPair.set(pair, enriched);
    await this.publisher.publishPairOpportunities(pair, enriched);
    return enriched;
  }

  getAllActiveOpportunities(): OpportunityEvent[] {
    const all: OpportunityEvent[] = [];
    for (const list of this.latestOpportunitiesByPair.values()) {
      all.push(...list);
    }
    return all;
  }

  stop(): void {
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }
}
