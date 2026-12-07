import WebSocket from 'ws';
import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface MexcBookTickerData {
  b?: unknown;
  B?: unknown;
  a?: unknown;
  A?: unknown;
}

interface MexcWsMessage {
  c?: unknown;
  s?: unknown;
  t?: unknown;
  d?: unknown;
}

export class MexcWsConnector extends BaseWsConnector {
  readonly exchange = 'mexc' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs;
  }

  protected getWsUrl(): string {
    return 'wss://wbs-api.mexc.com/ws';
  }

  protected override shouldIgnoreRawFrame(data: WebSocket.RawData, isBinary: boolean): boolean {
    if (isBinary) {
      return true;
    }
    const text = typeof data === 'string' ? data : data.toString('utf8');
    const trimmed = text.trim();
    return !trimmed.startsWith('{') && !trimmed.startsWith('[');
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        method: 'SUBSCRIPTION',
        params: this.pairs.map((pair) => `spot@public.bookTicker.v3.api@${pair.replace('-', '')}`),
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ method: 'PING' });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as MexcWsMessage;
    if (typeof msg.s !== 'string' || !msg.d || typeof msg.d !== 'object') {
      return [];
    }

    const data = msg.d as MexcBookTickerData;
    const tick = this.buildTick({
      rawSymbol: msg.s,
      bid: data.b,
      ask: data.a,
      bidQty: data.B,
      askQty: data.A,
      timestampMs: msg.t,
    });

    return tick ? [tick] : [];
  }
}
