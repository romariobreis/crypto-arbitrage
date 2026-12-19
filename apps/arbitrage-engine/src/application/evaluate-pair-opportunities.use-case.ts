import { type OpportunityEvent } from '@arb/contracts';
import { parseNormalizedPair } from '@arb/domain';
import { type MarketStateReaderPort } from '../domain/ports/market-state-reader.port.js';
import { type OpportunityPublisherPort } from '../domain/ports/opportunity-publisher.port.js';
import { ArbitrageCalculatorService } from '../domain/arbitrage-calculator.service.js';
import { RouteEvaluatorService } from '../domain/route-evaluator.service.js';
import { EnrichDepthUseCase } from './enrich-depth.use-case.js';

export interface EvaluatePairConfig {
  debounceMs: number;
  maxWaitMs?: number;
  nowMs: () => number;
  onError?: (pair: string, error: unknown) => void;
}

export class EvaluatePairOpportunitiesUseCase {
  private readonly pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly firstScheduledAtMs = new Map<string, number>();
  private readonly runningPairs = new Set<string>();
  private readonly rerunPairs = new Set<string>();
  private readonly pairVersion = new Map<string, number>();
  private readonly latestOpportunitiesByPair = new Map<string, OpportunityEvent[]>();
  private readonly maxWaitMs: number;
  private readonly onError: (pair: string, error: unknown) => void;
  private stopped = false;
  private sweeping = false;

  constructor(
    private readonly marketReader: MarketStateReaderPort,
    private readonly routeEvaluator: RouteEvaluatorService,
    private readonly calculator: ArbitrageCalculatorService,
    private readonly enrichDepth: EnrichDepthUseCase,
    private readonly publisher: OpportunityPublisherPort,
    private readonly config: EvaluatePairConfig,
  ) {
    this.maxWaitMs = config.maxWaitMs ?? Math.max(config.debounceMs, 250);
    this.onError =
      config.onError ??
      ((pair, error) => {
        console.error(`[EvaluatePair:${pair}] error:`, error);
      });
  }

  schedulePair(pair: string): void {
    if (this.stopped) return;

    const now = this.config.nowMs();
    const firstAt = this.firstScheduledAtMs.get(pair) ?? now;
    if (!this.firstScheduledAtMs.has(pair)) {
      this.firstScheduledAtMs.set(pair, firstAt);
    }

    const existing = this.pendingTimers.get(pair);
    if (existing) {
      clearTimeout(existing);
    }

    const elapsed = now - firstAt;
    if (elapsed >= this.maxWaitMs) {
      this.pendingTimers.delete(pair);
      this.firstScheduledAtMs.delete(pair);
      void this.evaluatePairNow(pair).catch((err) => this.onError(pair, err));
      return;
    }

    const delay = Math.min(this.config.debounceMs, Math.max(0, this.maxWaitMs - elapsed));
    const timer = setTimeout(() => {
      this.pendingTimers.delete(pair);
      this.firstScheduledAtMs.delete(pair);
      void this.evaluatePairNow(pair).catch((err) => this.onError(pair, err));
    }, delay);

    this.pendingTimers.set(pair, timer);
  }

  async evaluatePairNow(pair: string): Promise<OpportunityEvent[]> {
    if (this.stopped) return [];

    if (this.runningPairs.has(pair)) {
      this.rerunPairs.add(pair);
      return this.latestOpportunitiesByPair.get(pair) ?? [];
    }

    this.runningPairs.add(pair);
    let lastResult: OpportunityEvent[] = [];

    try {
      lastResult = await this.executeEvaluation(pair);
    } catch (err) {
      this.onError(pair, err);
    } finally {
      this.runningPairs.delete(pair);
      if (!this.stopped && this.rerunPairs.delete(pair)) {
        lastResult = await this.evaluatePairNow(pair);
      }
    }

    return lastResult;
  }

  private async executeEvaluation(pair: string): Promise<OpportunityEvent[]> {
    const nowMs = this.config.nowMs();
    const ticks = await this.marketReader.getTicksForPair(pair);
    const candidates = this.routeEvaluator.evaluate(pair, ticks, nowMs);

    const version = (this.pairVersion.get(pair) ?? 0) + 1;
    this.pairVersion.set(pair, version);

    if (candidates.length === 0) {
      await this.publisher.publishPairOpportunities(pair, []);
      this.latestOpportunitiesByPair.delete(pair);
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

    const baseOpportunities = candidates.map((candidate) => {
      const opp = this.calculator.calculate({
        pair,
        buyTick: candidate.buyTick,
        sellTick: candidate.sellTick,
        buyMeta: metaMap.get(candidate.buyTick.exchange) ?? null,
        sellMeta: metaMap.get(candidate.sellTick.exchange) ?? null,
        updatedAtMs: nowMs,
      });
      const cachedDepth = this.enrichDepth.getCachedDepth(opp);
      return cachedDepth ? { ...opp, depth: cachedDepth } : opp;
    });

    // Hot path: publish immediately without blocking on HTTP order book calls (< 250ms budget)
    await this.publisher.publishPairOpportunities(pair, baseOpportunities);
    this.latestOpportunitiesByPair.set(pair, baseOpportunities);

    // Async depth enrichment (fire-and-forget, version-guarded)
    void this.enrichAndRepublish(pair, version, baseOpportunities);

    return baseOpportunities;
  }

  private async enrichAndRepublish(
    pair: string,
    version: number,
    baseOpportunities: OpportunityEvent[],
  ): Promise<void> {
    try {
      const enriched = await this.enrichDepth.enrichTopN(baseOpportunities);
      if (this.stopped || this.pairVersion.get(pair) !== version) {
        return;
      }

      const changed = enriched.some((opp, idx) => opp.depth !== baseOpportunities[idx]?.depth);
      if (!changed) {
        return;
      }

      await this.publisher.publishPairOpportunities(pair, enriched);
      this.latestOpportunitiesByPair.set(pair, enriched);
    } catch (err) {
      this.onError(pair, err);
    }
  }

  getAllActiveOpportunities(): OpportunityEvent[] {
    const all: OpportunityEvent[] = [];
    for (const list of this.latestOpportunitiesByPair.values()) {
      all.push(...list);
    }
    return all;
  }

  private isPairStale(
    opps: OpportunityEvent[] | undefined,
    nowMs: number,
    maxAgeMs: number,
  ): boolean {
    return (
      opps !== undefined &&
      opps.length > 0 &&
      opps.every((opp) => !Number.isFinite(opp.updatedAtMs) || nowMs - opp.updatedAtMs > maxAgeMs)
    );
  }

  async sweepStalePairs(maxAgeMs = 45_000): Promise<number> {
    if (this.stopped || this.sweeping) return 0;

    this.sweeping = true;
    try {
      const nowMs = this.config.nowMs();
      const stalePairs: string[] = [];

      for (const [pair, opps] of this.latestOpportunitiesByPair.entries()) {
        if (this.isPairStale(opps, nowMs, maxAgeMs)) {
          stalePairs.push(pair);
        }
      }

      let sweptCount = 0;
      for (const pair of stalePairs) {
        if (this.stopped) break;
        if (!this.isPairStale(this.latestOpportunitiesByPair.get(pair), nowMs, maxAgeMs)) {
          continue;
        }
        await this.evaluatePairNow(pair);
        sweptCount += 1;
      }

      return sweptCount;
    } finally {
      this.sweeping = false;
    }
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
    this.firstScheduledAtMs.clear();
    this.rerunPairs.clear();
  }
}
