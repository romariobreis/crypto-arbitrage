import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector } from './base-ws.connector.js';

export const DEFAULT_COINBASE_PAIRS = [
  'BTC-USD',
  'ETH-USD',
  'SOL-USD',
  'XRP-USD',
  'DOGE-USD',
  'ADA-USD',
  'AVAX-USD',
  'LINK-USD',
  'BTC-USDT',
  'ETH-USDT',
  'SOL-USDT',
] as const;

interface CoinbaseExchangeTicker {
  type?: unknown;
  product_id?: unknown;
  best_bid?: unknown;
  best_bid_size?: unknown;
  best_ask?: unknown;
  best_ask_size?: unknown;
  volume_24h?: unknown;
  price?: unknown;
  time?: unknown;
}

interface CoinbaseAdvancedTicker {
  product_id?: unknown;
  best_bid?: unknown;
  best_bid_quantity?: unknown;
  best_ask?: unknown;
  best_ask_quantity?: unknown;
  volume_24_h?: unknown;
  price?: unknown;
}

interface CoinbaseAdvancedMessage {
  channel?: unknown;
  timestamp?: unknown;
  events?: Array<{ tickers?: CoinbaseAdvancedTicker[] }>;
}

export class CoinbaseWsConnector extends BaseWsConnector {
  readonly exchange = 'coinbase' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_COINBASE_PAIRS) {
    super();
    this.pairs = pairs;
  }

  protected getWsUrl(): string {
    return 'wss://ws-feed.exchange.coinbase.com';
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        type: 'subscribe',
        product_ids: [...this.pairs],
        channels: ['ticker'],
      },
    ];
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }

    const exchangeMsg = raw as CoinbaseExchangeTicker;
    if (exchangeMsg.type === 'ticker' && typeof exchangeMsg.product_id === 'string') {
      const volBase = this.toOptionalNonNegativeNumber(exchangeMsg.volume_24h);
      const price = this.toOptionalNonNegativeNumber(exchangeMsg.price ?? exchangeMsg.best_bid);
      const volume24hUsd = volBase !== null && price !== null ? volBase * price : null;

      const tick = this.buildTick({
        rawSymbol: exchangeMsg.product_id,
        bid: exchangeMsg.best_bid,
        ask: exchangeMsg.best_ask,
        bidQty: exchangeMsg.best_bid_size,
        askQty: exchangeMsg.best_ask_size,
        volume24hUsd,
        timestampMs: exchangeMsg.time,
      });
      return tick ? [tick] : [];
    }

    const advMsg = raw as CoinbaseAdvancedMessage;
    if (advMsg.channel === 'ticker' && Array.isArray(advMsg.events)) {
      const ticks: NormalizedTickEvent[] = [];
      for (const evt of advMsg.events) {
        if (!Array.isArray(evt.tickers)) {
          continue;
        }
        for (const t of evt.tickers) {
          if (typeof t.product_id !== 'string') {
            continue;
          }
          const volBase = this.toOptionalNonNegativeNumber(t.volume_24_h);
          const price = this.toOptionalNonNegativeNumber(t.price ?? t.best_bid);
          const volume24hUsd = volBase !== null && price !== null ? volBase * price : null;
          const tick = this.buildTick({
            rawSymbol: t.product_id,
            bid: t.best_bid,
            ask: t.best_ask,
            bidQty: t.best_bid_quantity,
            askQty: t.best_ask_quantity,
            volume24hUsd,
            timestampMs: advMsg.timestamp,
          });
          if (tick) {
            ticks.push(tick);
          }
        }
      }
      return ticks;
    }

    return [];
  }
}
