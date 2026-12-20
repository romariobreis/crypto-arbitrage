import { type Clock, type ExchangeId, type Logger } from '@arb/domain';
import { type ExchangeHealth, type NormalizedTickEvent } from '@arb/contracts';
import {
  type MarketDataSourcePort,
  type RestFallbackPort,
} from '../domain/ports/market-data-source.port.js';
import { type TickPublisherPort } from '../domain/ports/tick-publisher.port.js';
import { type HealthReporterPort } from '../domain/ports/health-reporter.port.js';
import {
  type FailoverConfig,
  FailoverStateMachine,
} from '../domain/services/failover-state-machine.js';

export interface ExchangeAdapterBundle {
  exchange: ExchangeId;
  primary: MarketDataSourcePort;
  ccxtFallback?: RestFallbackPort;
  directFallback?: RestFallbackPort;
}

export interface OrchestratorOptions {
  checkIntervalMs?: number;
  volumeRefreshIntervalMs?: number;
  stalePairAfterMs?: number;
  wsBatchIntervalMs?: number;
  failoverConfig?: Partial<FailoverConfig>;
  enableFailover?: boolean;
}

interface ExchangeRuntimeState {
  bundle: ExchangeAdapterBundle;
  stateMachine: FailoverStateMachine;
  pairLastSeenMs: Map<string, number>;
  restLatenciesMs: number[];
  restPollingInFlight: boolean;
}

const DEFAULT_CLOCK: Clock = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

const NOOP_LOGGER: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const MAX_LATENCY_SAMPLES = 20;
const DEFAULT_WS_BATCH_INTERVAL_MS = 25;
const PRUNE_STALE_PAIR_AFTER_MS = 5 * 60 * 1_000;

function computePercentile(samples: readonly number[], percentile: number): number | null {
  if (samples.length === 0) {
    return null;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? null;
}

export class ExchangeIngestionOrchestrator {
  private readonly bundles: readonly ExchangeAdapterBundle[];
  private readonly publisher: TickPublisherPort;
  private readonly healthReporter: HealthReporterPort;
  private readonly clock: Clock;
  private readonly logger: Logger;
  private readonly checkIntervalMs: number;
  private readonly volumeRefreshIntervalMs: number;
  private readonly stalePairAfterMs: number;
  private readonly wsBatchIntervalMs: number;
  private readonly failoverConfig: Partial<FailoverConfig>;
  private readonly enableFailover: boolean;

  private readonly states = new Map<ExchangeId, ExchangeRuntimeState>();
  private readonly wsTickBuffer = new Map<string, NormalizedTickEvent>();
  private checkTimer: NodeJS.Timeout | null = null;
  private volumeTimer: NodeJS.Timeout | null = null;
  private wsFlushTimer: NodeJS.Timeout | null = null;
  private stoppingPromise: Promise<void> | null = null;
  private running = false;

  constructor(params: {
    bundles: readonly ExchangeAdapterBundle[];
    publisher: TickPublisherPort;
    healthReporter: HealthReporterPort;
    clock?: Clock;
    logger?: Logger;
    options?: OrchestratorOptions;
  }) {
    this.bundles = params.bundles;
    this.publisher = params.publisher;
    this.healthReporter = params.healthReporter;
    this.clock = params.clock ?? DEFAULT_CLOCK;
    this.logger = params.logger ?? NOOP_LOGGER;
    this.checkIntervalMs = params.options?.checkIntervalMs ?? 5_000;
    this.volumeRefreshIntervalMs = params.options?.volumeRefreshIntervalMs ?? 60_000;
    this.stalePairAfterMs = params.options?.stalePairAfterMs ?? 15_000;
    this.wsBatchIntervalMs = params.options?.wsBatchIntervalMs ?? DEFAULT_WS_BATCH_INTERVAL_MS;
    this.failoverConfig = params.options?.failoverConfig ?? {};
    this.enableFailover = params.options?.enableFailover ?? true;
  }

  async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;

    const nowMs = this.clock.nowMs();
    for (const bundle of this.bundles) {
      this.states.set(bundle.exchange, {
        bundle,
        stateMachine: new FailoverStateMachine(nowMs, this.failoverConfig),
        pairLastSeenMs: new Map<string, number>(),
        restLatenciesMs: [],
        restPollingInFlight: false,
      });
    }

    await Promise.allSettled(
      this.bundles.map(async (bundle) => {
        try {
          await bundle.primary.start((tick) => {
            void this.handlePrimaryTick(bundle.exchange, tick);
          });
        } catch (err) {
          this.logger.error('Failed to start primary data source', {
            exchange: bundle.exchange,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }),
    );

    // Seed 24h volumes in background without blocking startup
    void this.refreshAllVolumes();

    this.checkTimer = setInterval(() => {
      void this.runHealthAndFailoverTick();
    }, this.checkIntervalMs);
    this.checkTimer.unref?.();

    this.volumeTimer = setInterval(() => {
      void this.refreshAllVolumes();
    }, this.volumeRefreshIntervalMs);
    this.volumeTimer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.stoppingPromise) {
      return this.stoppingPromise;
    }
    if (!this.running) {
      return;
    }

    this.stoppingPromise = this.performStop();
    try {
      await this.stoppingPromise;
    } finally {
      this.stoppingPromise = null;
    }
  }

  private async performStop(): Promise<void> {
    this.running = false;

    if (this.checkTimer) {
      clearInterval(this.checkTimer);
      this.checkTimer = null;
    }
    if (this.volumeTimer) {
      clearInterval(this.volumeTimer);
      this.volumeTimer = null;
    }
    if (this.wsFlushTimer) {
      clearTimeout(this.wsFlushTimer);
      this.wsFlushTimer = null;
    }

    await Promise.allSettled(this.bundles.map((bundle) => bundle.primary.stop()));
    await this.flushWsBatch();
    await this.publisher.close();
  }

  async handlePrimaryTick(exchange: ExchangeId, tick: NormalizedTickEvent): Promise<void> {
    const state = this.states.get(exchange);
    if (!state || !this.running) {
      return;
    }
    const nowMs = this.clock.nowMs();
    state.stateMachine.onWsTick(nowMs);
    state.pairLastSeenMs.set(tick.pair, nowMs);

    this.wsTickBuffer.set(`${exchange}:${tick.pair}`, tick);
    this.scheduleWsFlush();
  }

  async flushWsBatch(): Promise<void> {
    if (this.wsTickBuffer.size === 0) {
      return;
    }
    const batch = Array.from(this.wsTickBuffer.values());
    this.wsTickBuffer.clear();

    try {
      await this.publisher.publishBatch(batch);
    } catch (err) {
      this.logger.warn('Failed to publish primary tick batch', {
        count: batch.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private scheduleWsFlush(): void {
    if (this.wsFlushTimer !== null) {
      return;
    }
    this.wsFlushTimer = setTimeout(() => {
      this.wsFlushTimer = null;
      void this.flushWsBatch();
    }, this.wsBatchIntervalMs);
    this.wsFlushTimer.unref?.();
  }

  async runHealthAndFailoverTick(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.states.values()).map((state) => this.evaluateExchange(state)),
    );
  }

  async refreshAllVolumes(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.states.values()).map((state) => this.refreshExchangeVolumes(state)),
    );
  }

  getExchangeState(exchange: ExchangeId): { activeSource: string; status: string } | null {
    const state = this.states.get(exchange);
    if (!state) {
      return null;
    }
    return {
      activeSource: state.stateMachine.getActiveSource(),
      status: state.stateMachine.getStatus(),
    };
  }

  private async evaluateExchange(state: ExchangeRuntimeState): Promise<void> {
    const nowMs = this.clock.nowMs();
    const { bundle, stateMachine } = state;

    if (bundle.primary.getWsState?.() === 'disconnected') {
      stateMachine.onWsDisconnected();
    }

    let evaluation = stateMachine.evaluate(nowMs);

    if (
      this.enableFailover &&
      evaluation.activeSource !== 'ws_direct' &&
      !state.restPollingInFlight
    ) {
      state.restPollingInFlight = true;
      try {
        await this.executeRestFallback(state, evaluation.activeSource);
        evaluation = stateMachine.evaluate(this.clock.nowMs());
      } finally {
        state.restPollingInFlight = false;
      }
    }

    const reportNowMs = this.clock.nowMs();
    if (evaluation.activeSource === 'ws_direct') {
      for (const [pair, lastSeenMs] of state.pairLastSeenMs.entries()) {
        if (reportNowMs - lastSeenMs > PRUNE_STALE_PAIR_AFTER_MS) {
          state.pairLastSeenMs.delete(pair);
        }
      }
    }

    let staleSymbolCount = 0;
    for (const lastSeenMs of state.pairLastSeenMs.values()) {
      if (evaluation.status === 'down' || reportNowMs - lastSeenMs > this.stalePairAfterMs) {
        staleSymbolCount += 1;
      }
    }

    const health: ExchangeHealth = {
      exchange: bundle.exchange,
      status: evaluation.status,
      activeSource: evaluation.activeSource,
      wsState: bundle.primary.getWsState?.() ?? 'connected',
      reconnectCount: bundle.primary.getReconnectCount?.() ?? 0,
      stalenessSeconds: evaluation.stalenessSeconds,
      symbolCount: state.pairLastSeenMs.size,
      staleSymbolCount,
      restLatencyP50Ms: computePercentile(state.restLatenciesMs, 50),
      restLatencyP95Ms: computePercentile(state.restLatenciesMs, 95),
      updatedAtMs: reportNowMs,
    };

    try {
      await this.healthReporter.reportHealth(health);
    } catch (err) {
      this.logger.warn('Failed to report exchange health', {
        exchange: bundle.exchange,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async executeRestFallback(
    state: ExchangeRuntimeState,
    activeSource: ExchangeHealth['activeSource'],
  ): Promise<void> {
    const { bundle, stateMachine } = state;

    if (activeSource === 'ccxt_rest_fallback' && bundle.ccxtFallback) {
      try {
        const result = await bundle.ccxtFallback.fetchAllTickers();
        this.recordLatency(state, result.latencyMs);
        if (result.ticks.length === 0) {
          stateMachine.onCcxtFailure();
          this.logger.warn('CCXT REST fallback returned 0 ticks', {
            exchange: bundle.exchange,
          });
        } else {
          await this.publishRestTicks(state, 'ccxt_rest_fallback', result.ticks);
          return;
        }
      } catch (err) {
        stateMachine.onCcxtFailure();
        this.logger.warn('CCXT REST fallback failed', {
          exchange: bundle.exchange,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Either already in direct_rest_fallback or just escalated from CCXT failure
    if (
      (stateMachine.getActiveSource() === 'direct_rest_fallback' || !bundle.ccxtFallback) &&
      bundle.directFallback
    ) {
      try {
        const result = await bundle.directFallback.fetchAllTickers();
        this.recordLatency(state, result.latencyMs);
        await this.publishRestTicks(state, 'direct_rest_fallback', result.ticks);
      } catch (err) {
        this.logger.warn('Direct REST fallback failed', {
          exchange: bundle.exchange,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async publishRestTicks(
    state: ExchangeRuntimeState,
    source: 'ccxt_rest_fallback' | 'direct_rest_fallback',
    ticks: readonly NormalizedTickEvent[],
  ): Promise<void> {
    if (ticks.length === 0) {
      return;
    }
    const nowMs = this.clock.nowMs();
    state.stateMachine.onRestTick(source, nowMs);

    for (const tick of ticks) {
      state.pairLastSeenMs.set(tick.pair, nowMs);
    }

    try {
      await this.publisher.publishBatch([...ticks]);
    } catch (err) {
      this.logger.warn('Failed to publish REST fallback ticks', {
        exchange: state.bundle.exchange,
        count: ticks.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async refreshExchangeVolumes(state: ExchangeRuntimeState): Promise<void> {
    const { bundle } = state;
    if (!bundle.primary.updateVolumeCache) {
      return;
    }

    const source = bundle.directFallback ?? bundle.ccxtFallback;
    if (!source) {
      return;
    }

    try {
      const result = await source.fetchAllTickers();
      const volumeMap = new Map<string, number>();
      for (const tick of result.ticks) {
        if (tick.volume24hUsd !== null) {
          volumeMap.set(tick.pair, tick.volume24hUsd);
        }
      }
      if (volumeMap.size > 0) {
        bundle.primary.updateVolumeCache(volumeMap);
      }
    } catch (err) {
      this.logger.debug('Volume refresh failed', {
        exchange: bundle.exchange,
        error: formatErrorMessage(err),
      });
    }
  }

  private recordLatency(state: ExchangeRuntimeState, latencyMs: number): void {
    state.restLatenciesMs.push(latencyMs);
    if (state.restLatenciesMs.length > MAX_LATENCY_SAMPLES) {
      state.restLatenciesMs.shift();
    }
  }
}

function formatErrorMessage(err: unknown, depth = 0): string {
  if (depth > 3 || err === null || err === undefined) {
    return '';
  }
  if (!(err instanceof Error)) {
    return String(err).trim();
  }
  const message = err.message.trim();
  const code =
    'code' in err && (typeof err.code === 'string' || typeof err.code === 'number')
      ? String(err.code).trim()
      : '';
  const aggregateParts =
    err instanceof AggregateError
      ? err.errors.map((inner) => formatErrorMessage(inner, depth + 1)).filter(Boolean)
      : [];
  const causeDetail = 'cause' in err ? formatErrorMessage(err.cause, depth + 1) : '';

  const parts: string[] = [];
  if (message) {
    parts.push(message);
  }
  if (aggregateParts.length > 0) {
    parts.push(aggregateParts.join('; '));
  }
  if (causeDetail && causeDetail !== message) {
    parts.push(causeDetail);
  }
  if (parts.length > 0) {
    return parts.join(' ');
  }
  if (code) {
    return code;
  }
  return err.name || 'UnknownError';
}
