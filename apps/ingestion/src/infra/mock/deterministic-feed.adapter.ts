import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';
import {
  type MarketDataSourcePort,
  type WsConnectionState,
} from '../../domain/ports/market-data-source.port.js';

export interface MockPairSeed {
  pair: string;
  basePrice: number;
  volume24hUsd: number;
}

export const DEFAULT_MOCK_PAIRS: readonly MockPairSeed[] = [
  { pair: 'BTC-USDT', basePrice: 95000, volume24hUsd: 1_250_000_000 },
  { pair: 'ETH-USDT', basePrice: 3400, volume24hUsd: 620_000_000 },
  { pair: 'SOL-USDT', basePrice: 190, volume24hUsd: 310_000_000 },
  { pair: 'XRP-USDT', basePrice: 2.35, volume24hUsd: 240_000_000 },
  { pair: 'ENS-USDT', basePrice: 32.5, volume24hUsd: 45_000_000 },
];

export function getMockExchangeOffset(exchangeIndex: number, pair: string): number {
  const maxIndex = Math.max(1, EXCHANGE_IDS.length - 1);
  if (pair === 'ENS-USDT') {
    if (exchangeIndex === 0) return -0.018; // binance low ask -> >3.0% net spread
    if (exchangeIndex === 1) return 0.019; // okx strictly highest bid
    if (exchangeIndex === 3) return 0.017; // gateio second-highest bid (no tie with okx)
    return ((exchangeIndex / maxIndex) * 2 - 1) * 0.005;
  }
  if (pair === 'XRP-USDT') {
    if (exchangeIndex === 0) return -0.009; // binance lowest ask (withdraw disabled in mock metadata)
    return 0.0075 + ((exchangeIndex - 1) / Math.max(1, maxIndex - 1)) * 0.0015;
  }
  // Moderate spreads (~1.0%-1.5% net, strictly < 2.0%) for BTC, ETH, SOL
  return ((exchangeIndex / maxIndex) * 2 - 1) * 0.0075;
}

export function computeMockBidAsk(
  basePrice: number,
  exchangeIndex: number,
  pair: string,
  step = 0,
): { bid: number; ask: number } {
  const wave = (((step + exchangeIndex) % 5) - 2) * 0.0001;
  const exchangeOffset = getMockExchangeOffset(exchangeIndex, pair);
  const mid = basePrice * (1 + exchangeOffset + wave);
  const halfSpread = mid * 0.0002;
  return {
    bid: Number((mid - halfSpread).toFixed(6)),
    ask: Number((mid + halfSpread).toFixed(6)),
  };
}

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
      // Deterministic pair-specific offsets & tiny wave for repeatable E2E scenarios
      const { bid, ask } = computeMockBidAsk(seed.basePrice, exchangeIndex, seed.pair, this.step);

      const tick: NormalizedTickEvent = {
        exchange: this.exchange,
        pair: seed.pair,
        bid,
        ask,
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
