import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface BinanceBookTickerPayload {
  s?: unknown;
  b?: unknown;
  B?: unknown;
  a?: unknown;
  A?: unknown;
  E?: unknown;
  data?: BinanceBookTickerPayload;
}

export class BinanceWsConnector extends BaseWsConnector {
  readonly exchange = 'binance' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    const streams = this.pairs.map((pair) => `${pair.replace('-', '').toLowerCase()}@bookTicker`);
    return `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
  }

  protected getSubscribeMessages(): unknown[] {
    return [];
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as BinanceBookTickerPayload;
    const payload = msg.data && typeof msg.data === 'object' ? msg.data : msg;

    if (typeof payload.s !== 'string') {
      return [];
    }

    const tick = this.buildTick({
      rawSymbol: payload.s,
      bid: payload.b,
      ask: payload.a,
      bidQty: payload.B,
      askQty: payload.A,
      timestampMs: payload.E,
    });

    return tick ? [tick] : [];
  }
}
