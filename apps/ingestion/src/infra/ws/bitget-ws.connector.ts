import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface BitgetTickerItem {
  instId?: unknown;
  bidPr?: unknown;
  bidSz?: unknown;
  askPr?: unknown;
  askSz?: unknown;
  quoteVolume?: unknown;
  ts?: unknown;
}

interface BitgetWsMessage {
  event?: unknown;
  action?: unknown;
  data?: unknown;
}

export class BitgetWsConnector extends BaseWsConnector {
  readonly exchange = 'bitget' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    return 'wss://ws.bitget.com/v2/ws/public';
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        op: 'subscribe',
        args: this.pairs.map((pair) => ({
          instType: 'SPOT',
          channel: 'ticker',
          instId: pair.replace('-', ''),
        })),
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return 'ping';
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as BitgetWsMessage;
    if (msg.event !== undefined || !Array.isArray(msg.data)) {
      return [];
    }

    const ticks: NormalizedTickEvent[] = [];
    for (const item of msg.data) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const ticker = item as BitgetTickerItem;
      if (typeof ticker.instId !== 'string') {
        continue;
      }
      const tick = this.buildTick({
        rawSymbol: ticker.instId,
        bid: ticker.bidPr,
        ask: ticker.askPr,
        bidQty: ticker.bidSz,
        askQty: ticker.askSz,
        volume24hUsd: ticker.quoteVolume,
        timestampMs: ticker.ts,
      });
      if (tick) {
        ticks.push(tick);
      }
    }
    return ticks;
  }
}
