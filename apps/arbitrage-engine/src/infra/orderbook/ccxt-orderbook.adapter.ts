import ccxt from 'ccxt';
import { REDIS_KEYS } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type Redis } from 'ioredis';
import {
  type OrderBookLevel,
  type OrderBookProviderPort,
  type OrderBookSnapshot,
} from '../../domain/ports/orderbook-provider.port.js';
import { CCXT_EXCHANGE_ID_MAP, EXCHANGE_BOOK_LEVEL_LIMITS } from './exchange-book-limits.js';

type CcxtExchangeInstance = {
  fetchOrderBook(
    symbol: string,
    limit?: number,
  ): Promise<{ asks?: Array<[number, number]>; bids?: Array<[number, number]> }>;
};

export class CcxtOrderBookAdapter implements OrderBookProviderPort {
  private readonly clients = new Map<ExchangeId, CcxtExchangeInstance>();
  private readonly bookCacheTtlSeconds = 240; // 4 minutes

  constructor(private readonly redis: Redis) {}

  async getOrderBook(exchange: ExchangeId, pair: string): Promise<OrderBookSnapshot | null> {
    const cacheKey = REDIS_KEYS.ORDERBOOK(exchange, pair);

    try {
      const raw = await this.redis.get(cacheKey);
      if (raw) {
        return JSON.parse(raw) as OrderBookSnapshot;
      }
    } catch {
      // Cache read failure is non-fatal
    }

    const client = this.getOrCreateClient(exchange);
    if (!client) {
      return null;
    }

    try {
      const symbol = pair.replace('-', '/');
      const limit = EXCHANGE_BOOK_LEVEL_LIMITS[exchange] ?? 100;
      const book = await client.fetchOrderBook(symbol, limit);

      const asks: OrderBookLevel[] = (book.asks ?? [])
        .map(([p, q]) => [Number(p), Number(q)] as OrderBookLevel)
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);
      const bids: OrderBookLevel[] = (book.bids ?? [])
        .map(([p, q]) => [Number(p), Number(q)] as OrderBookLevel)
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);

      const snapshot: OrderBookSnapshot = {
        exchange,
        pair,
        asks,
        bids,
        fetchedAtMs: Date.now(),
      };

      try {
        await this.redis.set(cacheKey, JSON.stringify(snapshot), 'EX', this.bookCacheTtlSeconds);
      } catch {
        // Cache write failure is non-fatal
      }

      return snapshot;
    } catch {
      return null;
    }
  }

  private getOrCreateClient(exchange: ExchangeId): CcxtExchangeInstance | null {
    const cached = this.clients.get(exchange);
    if (cached) return cached;

    const ccxtId = CCXT_EXCHANGE_ID_MAP[exchange];
    const ExchangeCtor = (
      ccxt as unknown as Record<string, new (opts: Record<string, unknown>) => CcxtExchangeInstance>
    )[ccxtId];
    if (!ExchangeCtor) {
      return null;
    }

    const instance = new ExchangeCtor({ enableRateLimit: true, timeout: 5000 });
    this.clients.set(exchange, instance);
    return instance;
  }
}
