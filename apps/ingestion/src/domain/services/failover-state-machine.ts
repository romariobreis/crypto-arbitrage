import { type ExchangeHealth } from '@arb/contracts';

export type DataSourceLayer = ExchangeHealth['activeSource'];
export type ExchangeHealthStatus = ExchangeHealth['status'];

export interface FailoverConfig {
  staleAfterMs: number;
  downAfterMs: number;
  wsRecoveryStableMs: number;
  ccxtConsecutiveFailuresThreshold: number;
}

export const DEFAULT_FAILOVER_CONFIG: FailoverConfig = {
  staleAfterMs: 15_000,
  downAfterMs: 30_000,
  wsRecoveryStableMs: 10_000,
  ccxtConsecutiveFailuresThreshold: 2,
};

export interface FailoverEvaluation {
  activeSource: DataSourceLayer;
  status: ExchangeHealthStatus;
  stalenessSeconds: number;
}

export class FailoverStateMachine {
  private readonly config: FailoverConfig;
  private readonly startedAtMs: number;
  private activeSource: DataSourceLayer = 'ws_direct';
  private status: ExchangeHealthStatus = 'healthy';
  private lastWsTickAtMs: number | null = null;
  private lastAnyTickAtMs: number | null = null;
  private wsStableSinceMs: number | null = null;
  private consecutiveCcxtFailures = 0;

  constructor(nowMs: number, config: Partial<FailoverConfig> = {}) {
    this.startedAtMs = nowMs;
    this.config = { ...DEFAULT_FAILOVER_CONFIG, ...config };
  }

  getActiveSource(): DataSourceLayer {
    return this.activeSource;
  }

  getStatus(): ExchangeHealthStatus {
    return this.status;
  }

  onWsTick(nowMs: number): void {
    if (this.lastWsTickAtMs !== null && nowMs - this.lastWsTickAtMs > this.config.staleAfterMs) {
      this.wsStableSinceMs = null;
    }

    this.lastWsTickAtMs = nowMs;
    this.lastAnyTickAtMs = nowMs;

    if (this.wsStableSinceMs === null) {
      this.wsStableSinceMs = nowMs;
    }

    if (this.activeSource !== 'ws_direct') {
      if (nowMs - this.wsStableSinceMs >= this.config.wsRecoveryStableMs) {
        this.activeSource = 'ws_direct';
        this.status = 'healthy';
        this.consecutiveCcxtFailures = 0;
      }
    } else {
      this.status = 'healthy';
    }
  }

  onWsDisconnected(): void {
    this.wsStableSinceMs = null;
  }

  onRestTick(source: 'ccxt_rest_fallback' | 'direct_rest_fallback', nowMs: number): void {
    this.lastAnyTickAtMs = nowMs;
    if (source === 'ccxt_rest_fallback') {
      this.consecutiveCcxtFailures = 0;
    }
    if (this.status === 'down') {
      this.status = 'degraded';
    }
  }

  onCcxtFailure(): void {
    this.consecutiveCcxtFailures += 1;
    if (
      this.activeSource === 'ccxt_rest_fallback' &&
      this.consecutiveCcxtFailures >= this.config.ccxtConsecutiveFailuresThreshold
    ) {
      this.activeSource = 'direct_rest_fallback';
    }
  }

  evaluate(nowMs: number): FailoverEvaluation {
    const wsRefMs = this.lastWsTickAtMs ?? this.startedAtMs;
    const anyRefMs = this.lastAnyTickAtMs ?? this.startedAtMs;
    const wsStalenessMs = Math.max(0, nowMs - wsRefMs);
    const anyStalenessMs = Math.max(0, nowMs - anyRefMs);

    if (this.activeSource === 'ws_direct') {
      if (wsStalenessMs > this.config.staleAfterMs) {
        this.activeSource = 'ccxt_rest_fallback';
        this.wsStableSinceMs = null;
        this.status = anyStalenessMs > this.config.downAfterMs ? 'down' : 'degraded';
      } else {
        this.status = 'healthy';
      }
    } else {
      const wsHealthyForRecovery =
        this.wsStableSinceMs !== null &&
        this.lastWsTickAtMs !== null &&
        wsStalenessMs <= this.config.staleAfterMs &&
        this.lastWsTickAtMs - this.wsStableSinceMs >= this.config.wsRecoveryStableMs;

      if (wsHealthyForRecovery) {
        this.activeSource = 'ws_direct';
        this.status = 'healthy';
        this.consecutiveCcxtFailures = 0;
      } else if (anyStalenessMs > this.config.downAfterMs) {
        this.status = 'down';
      } else {
        this.status = 'degraded';
      }
    }

    return {
      activeSource: this.activeSource,
      status: this.status,
      stalenessSeconds: Math.round((anyStalenessMs / 1000) * 100) / 100,
    };
  }
}
