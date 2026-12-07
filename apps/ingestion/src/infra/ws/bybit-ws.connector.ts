import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface BybitTickerData {
  symbol?: unknown;
  bid1Price?: unknown;
  bid1Size?: unknown;
  ask1Price?: unknown;
  ask1Size?: unknown;
  turnover24h?: unknown;
}

interface BybitWsMessage {
  op?: unknown;
  topic?: unknown;
  ts?: unknown;
  data?: unknown;
}

export class BybitWsConnector extends BaseWsConnector {
  readonly exchange = 'bybit' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs;
  }

  protected getWsUrl(): string {
    return 'wss://stream.bybit.com/v5/public/spot';
  }

  protected getSubscribeMessages(): unknown[] {
    const args = this.pairs.map((pair) => `tickers.${pair.replace('-', '')}`);
    return [{ op: 'subscribe', args }];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ op: 'ping' });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as BybitWsMessage;
    if (
      msg.op !== undefined ||
      typeof msg.topic !== 'string' ||
      !msg.data ||
      typeof msg.data !== 'object'
    ) {
      return [];
    }

    const data = msg.data as BybitTickerData;
    if (typeof data.symbol !== 'string') {
      return [];
    }

    const tick = this.buildTick({
      rawSymbol: data.symbol,
      bid: data.bid1Price,
      ask: data.ask1Price,
      bidQty: data.bid1Size,
      askQty: data.ask1Size,
      volume24hUsd: data.turnover24h,
      timestampMs: msg.ts,
    });

    return tick ? [tick] : [];
  }
}
