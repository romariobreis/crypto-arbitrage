import { type NormalizedTickEvent } from '@arb/contracts';

export interface RouteCandidate {
  pair: string;
  buyTick: NormalizedTickEvent;
  sellTick: NormalizedTickEvent;
  grossSpreadPct: number;
}

export interface RouteEvaluatorOptions {
  maxStalenessMs?: number;
  minGrossSpreadPct?: number;
  maxGrossSpreadPct?: number;
}

export class RouteEvaluatorService {
  private readonly maxStalenessMs: number;
  private readonly minGrossSpreadPct: number;
  private readonly maxGrossSpreadPct: number;

  constructor(options: RouteEvaluatorOptions = {}) {
    this.maxStalenessMs = options.maxStalenessMs ?? 30_000;
    this.minGrossSpreadPct = options.minGrossSpreadPct ?? 0.1;
    this.maxGrossSpreadPct = options.maxGrossSpreadPct ?? 50;
  }

  evaluate(pair: string, ticks: readonly NormalizedTickEvent[], nowMs: number): RouteCandidate[] {
    const validTicks = ticks.filter((tick) => {
      if (tick.pair !== pair) return false;
      if (nowMs - tick.timestampMs > this.maxStalenessMs) return false;
      if (tick.bid <= 0 || tick.ask <= 0) return false;
      if (tick.bid >= tick.ask) return false;
      return true;
    });

    const candidates: RouteCandidate[] = [];

    for (const buyTick of validTicks) {
      for (const sellTick of validTicks) {
        if (buyTick.exchange === sellTick.exchange) continue;

        const grossSpreadPct = ((sellTick.bid - buyTick.ask) / buyTick.ask) * 100;
        if (grossSpreadPct < this.minGrossSpreadPct || grossSpreadPct > this.maxGrossSpreadPct) {
          continue;
        }

        candidates.push({
          pair,
          buyTick,
          sellTick,
          grossSpreadPct,
        });
      }
    }

    return candidates.sort((a, b) => b.grossSpreadPct - a.grossSpreadPct);
  }
}
