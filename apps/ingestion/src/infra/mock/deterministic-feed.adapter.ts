import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';
import {
  type MarketDataSourcePort,
  type WsConnectionState,
} from '../../domain/ports/market-data-source.port.js';

interface MockPairSeed {
  pair: string;
  basePrice: number;
  volume24hUsd: number;
}

const DEFAULT_MOCK_PAIRS: readonly MockPairSeed[] = [
  { pair: 'BTC-USDT', basePrice: 95000, volume24hUsd: 1_250_000_000 },
  { pair: 'ETH-USDT', basePrice: 3400, volume24hUsd: 620_000_000 },
  { pair: 'SOL-USDT', basePrice: 190, volume24hUsd: 310_000_000 },
  { pair: 'XRP-USDT', basePrice: 2.35, volume24hUsd: 240_000_000 },
  { pair: 'ENS-USDT', basePrice: 32.5, volume24hUsd: 45_000_000 },
];

export class DeterministicFeedAdapter implements MarketDataSourcePort {
  readonly exchange: ExchangeId;
  private readonly intervalMs: number;
  private readonly pairs: readonly MockPairSeed[];
  private timer: NodeJS.Timeout | null = null;
  private lastTickAtMs: number | null = null;
  private wsState: WsConnectionState = 'disconnected';
  private step = 0;

  constructor(
    exchange: ExchangeId,
    options: { intervalMs?: number; pairs?: readonly MockPairSeed[] } = {},
  ) {
    this.exchange = exchange;
    this.intervalMs = options.intervalMs ?? 1_000;
    this.pairs = options.pairs ?? DEFAULT_MOCK_PAIRS;
  }

  async start(onTick: (tick: NormalizedTickEvent) => void): Promise<void> {
    if (this.timer) {
      return;
    }
    this.wsState = 'connected';
    this.emitBatch(onTick);

    this.timer = setInterval(() => {
      this.emitBatch(onTick);
    }, this.intervalMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.wsState = 'disconnected';
  }

  getLastTickAtMs(): number | null {
    return this.lastTickAtMs;
  }

  getWsState(): WsConnectionState {
    return this.wsState;
  }

  getReconnectCount(): number {
    return 0;
  }

  getErrorCount(): number {
    return 0;
  }

  private emitBatch(onTick: (tick: NormalizedTickEvent) => void): void {
    const exchangeIndex = EXCHANGE_IDS.indexOf(this.exchange);
    const nowMs = Date.now();
    this.step += 1;

    for (const seed of this.pairs) {
      // Deterministic small spread & cross-exchange offset for repeatable E2E scenarios
      const wave = (((this.step + exchangeIndex) % 5) - 2) * 0.0004;
      const exchangeOffset = (exchangeIndex - 4.5) * 0.0005;
      const mid = seed.basePrice * (1 + exchangeOffset + wave);
      const halfSpread = mid * 0.0002;

      const tick: NormalizedTickEvent = {
        exchange: this.exchange,
        pair: seed.pair,
        bid: Number((mid - halfSpread).toFixed(6)),
        ask: Number((mid + halfSpread).toFixed(6)),
        bidQty: 1.5 + exchangeIndex * 0.25,
        askQty: 1.5 + exchangeIndex * 0.25,
        volume24hUsd: seed.volume24hUsd,
        source: 'ws_direct',
        timestampMs: nowMs,
      };

      this.lastTickAtMs = nowMs;
      onTick(tick);
    }
  }
}
