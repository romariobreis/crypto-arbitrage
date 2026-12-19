import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface OkxTickerItem {
  instId?: unknown;
  bidPx?: unknown;
  bidSz?: unknown;
  askPx?: unknown;
  askSz?: unknown;
  volCcy24h?: unknown;
  ts?: unknown;
}

interface OkxWsMessage {
  event?: unknown;
  data?: unknown;
}

export class OkxWsConnector extends BaseWsConnector {
  readonly exchange = 'okx' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    return 'wss://ws.okx.com:8443/ws/v5/public';
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        op: 'subscribe',
        args: this.pairs.map((pair) => ({ channel: 'tickers', instId: pair })),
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
    const msg = raw as OkxWsMessage;
    if (msg.event !== undefined || !Array.isArray(msg.data)) {
      return [];
    }

    const ticks: NormalizedTickEvent[] = [];
    for (const item of msg.data) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const ticker = item as OkxTickerItem;
      if (typeof ticker.instId !== 'string') {
        continue;
      }
      const tick = this.buildTick({
        rawSymbol: ticker.instId,
        bid: ticker.bidPx,
        ask: ticker.askPx,
        bidQty: ticker.bidSz,
        askQty: ticker.askSz,
        volume24hUsd: ticker.volCcy24h,
        timestampMs: ticker.ts,
      });
      if (tick) {
        ticks.push(tick);
      }
    }
    return ticks;
  }
}
