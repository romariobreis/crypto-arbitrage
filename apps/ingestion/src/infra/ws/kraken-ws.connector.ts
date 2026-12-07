import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface KrakenTickerItem {
  symbol?: unknown;
  bid?: unknown;
  bid_qty?: unknown;
  ask?: unknown;
  ask_qty?: unknown;
  volume?: unknown;
  vwap?: unknown;
}

interface KrakenWsMessage {
  channel?: unknown;
  type?: unknown;
  data?: unknown;
}

export class KrakenWsConnector extends BaseWsConnector {
  readonly exchange = 'kraken' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs;
  }

  protected getWsUrl(): string {
    return 'wss://ws.kraken.com/v2';
  }

  protected getSubscribeMessages(): unknown[] {
    const symbols = this.pairs.map((pair) => {
      const [base, quote] = pair.split('-');
      const krakenBase = base === 'BTC' ? 'XBT' : base;
      return `${krakenBase}/${quote}`;
    });
    return [
      {
        method: 'subscribe',
        params: {
          channel: 'ticker',
          symbol: symbols,
        },
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ method: 'ping' });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as KrakenWsMessage;
    if (msg.channel !== 'ticker' || !Array.isArray(msg.data)) {
      return [];
    }

    const ticks: NormalizedTickEvent[] = [];
    for (const item of msg.data) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const ticker = item as KrakenTickerItem;
      if (typeof ticker.symbol !== 'string') {
        continue;
      }

      const volBase = this.toOptionalNonNegativeNumber(ticker.volume);
      const vwap = this.toOptionalNonNegativeNumber(ticker.vwap ?? ticker.bid);
      const volume24hUsd = volBase !== null && vwap !== null ? volBase * vwap : null;

      const tick = this.buildTick({
        rawSymbol: ticker.symbol,
        bid: ticker.bid,
        ask: ticker.ask,
        bidQty: ticker.bid_qty,
        askQty: ticker.ask_qty,
        volume24hUsd,
      });
      if (tick) {
        ticks.push(tick);
      }
    }
    return ticks;
  }
}
