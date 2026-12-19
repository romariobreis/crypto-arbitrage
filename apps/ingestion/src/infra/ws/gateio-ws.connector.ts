import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface GateioTickerResult {
  currency_pair?: unknown;
  highest_bid?: unknown;
  lowest_ask?: unknown;
  quote_volume?: unknown;
  s?: unknown;
  b?: unknown;
  B?: unknown;
  a?: unknown;
  A?: unknown;
  t?: unknown;
}

interface GateioWsMessage {
  channel?: unknown;
  event?: unknown;
  time?: unknown;
  time_ms?: unknown;
  result?: unknown;
}

export class GateioWsConnector extends BaseWsConnector {
  readonly exchange = 'gateio' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    return 'wss://api.gateio.ws/ws/v4/';
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        time: Math.floor(Date.now() / 1000),
        channel: 'spot.tickers',
        event: 'subscribe',
        payload: this.pairs.map((pair) => pair.replace('-', '_')),
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({
      time: Math.floor(Date.now() / 1000),
      channel: 'spot.ping',
    });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as GateioWsMessage;
    if (msg.event !== 'update' || !msg.result || typeof msg.result !== 'object') {
      return [];
    }

    const res = msg.result as GateioTickerResult;
    const rawSymbol =
      typeof res.currency_pair === 'string'
        ? res.currency_pair
        : typeof res.s === 'string'
          ? res.s
          : null;

    if (!rawSymbol) {
      return [];
    }

    const tick = this.buildTick({
      rawSymbol,
      bid: res.highest_bid ?? res.b,
      ask: res.lowest_ask ?? res.a,
      bidQty: res.B ?? 0,
      askQty: res.A ?? 0,
      volume24hUsd: res.quote_volume,
      timestampMs: res.t ?? msg.time_ms ?? msg.time,
    });

    return tick ? [tick] : [];
  }
}
