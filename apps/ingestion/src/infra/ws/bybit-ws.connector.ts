import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface BybitOrderbookData {
  s?: unknown;
  b?: unknown;
  a?: unknown;
}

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

const BYBIT_MAX_ARGS_PER_SUBSCRIBE = 10;

export class BybitWsConnector extends BaseWsConnector {
  readonly exchange = 'bybit' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    return 'wss://stream.bybit.com/v5/public/spot';
  }

  protected getSubscribeMessages(): unknown[] {
    const args = this.pairs.map((pair) => `orderbook.1.${pair.replace('-', '')}`);
    const messages: unknown[] = [];
    for (let i = 0; i < args.length; i += BYBIT_MAX_ARGS_PER_SUBSCRIBE) {
      messages.push({
        op: 'subscribe',
        args: args.slice(i, i + BYBIT_MAX_ARGS_PER_SUBSCRIBE),
      });
    }
    return messages;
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

    if (msg.topic.startsWith('orderbook.1.')) {
      const ob = msg.data as BybitOrderbookData;
      if (typeof ob.s !== 'string' || !Array.isArray(ob.b) || !Array.isArray(ob.a)) {
        return [];
      }
      const bestBid = Array.isArray(ob.b[0]) ? ob.b[0] : null;
      const bestAsk = Array.isArray(ob.a[0]) ? ob.a[0] : null;
      if (!bestBid || !bestAsk) {
        return [];
      }

      const tick = this.buildTick({
        rawSymbol: ob.s,
        bid: bestBid[0],
        bidQty: bestBid[1],
        ask: bestAsk[0],
        askQty: bestAsk[1],
        timestampMs: msg.ts,
      });
      return tick ? [tick] : [];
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
