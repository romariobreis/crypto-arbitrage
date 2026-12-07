import ccxt from 'ccxt';
import { REDIS_KEYS } from '@arb/contracts';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { type Redis } from 'ioredis';
import { z } from 'zod';
import {
  type OrderBookLevel,
  type OrderBookProviderPort,
  type OrderBookSnapshot,
} from '../../domain/ports/orderbook-provider.port.js';
import { CCXT_EXCHANGE_ID_MAP, EXCHANGE_BOOK_LEVEL_LIMITS } from './exchange-book-limits.js';

const OrderBookLevelSchema = z.tuple([z.number().positive(), z.number().positive()]);

export const OrderBookSnapshotSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  pair: z.string().min(1),
  asks: z.array(OrderBookLevelSchema),
  bids: z.array(OrderBookLevelSchema),
  rawAsksCount: z.number().int().nonnegative().optional(),
  rawBidsCount: z.number().int().nonnegative().optional(),
  fetchedAtMs: z.number().int().positive(),
});

export type CcxtExchangeInstance = {
  fetchOrderBook(
    symbol: string,
    limit?: number,
  ): Promise<{ asks?: Array<[number, number]>; bids?: Array<[number, number]> }>;
};

export type CcxtClientFactory = (exchange: ExchangeId) => CcxtExchangeInstance | null;

export class CcxtOrderBookAdapter implements OrderBookProviderPort {
  private readonly clients = new Map<ExchangeId, CcxtExchangeInstance>();
  private readonly inflight = new Map<string, Promise<OrderBookSnapshot | null>>();
  private readonly bookCacheTtlSeconds = 240; // 4 minutes

  constructor(
    private readonly redis: Redis,
    private readonly clientFactory?: CcxtClientFactory,
  ) {}

  async getOrderBook(exchange: ExchangeId, pair: string): Promise<OrderBookSnapshot | null> {
    const key = `${exchange}:${pair}`;
    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = this.loadOrderBook(exchange, pair).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  private async loadOrderBook(
    exchange: ExchangeId,
    pair: string,
  ): Promise<OrderBookSnapshot | null> {
    const cacheKey = REDIS_KEYS.ORDERBOOK(exchange, pair);

    try {
      const raw = await this.redis.get(cacheKey);
      if (raw) {
        const parsed = OrderBookSnapshotSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          return parsed.data;
        }
      }
    } catch {
      // Cache read or corrupt JSON failure is non-fatal
    }

    const client = this.getOrCreateClient(exchange);
    if (!client) {
      return null;
    }

    try {
      const symbol = pair.replace('-', '/');
      const limit = EXCHANGE_BOOK_LEVEL_LIMITS[exchange] ?? 100;
      const book = await client.fetchOrderBook(symbol, limit);

      const rawAsks = book.asks ?? [];
      const rawBids = book.bids ?? [];

      const asks: OrderBookLevel[] = rawAsks
        .map(([p, q]) => [Number(p), Number(q)] as OrderBookLevel)
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);
      const bids: OrderBookLevel[] = rawBids
        .map(([p, q]) => [Number(p), Number(q)] as OrderBookLevel)
        .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0);

      const snapshot: OrderBookSnapshot = {
        exchange,
        pair,
        asks,
        bids,
        rawAsksCount: rawAsks.length,
        rawBidsCount: rawBids.length,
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

    if (this.clientFactory) {
      const custom = this.clientFactory(exchange);
      if (custom) {
        this.clients.set(exchange, custom);
      }
      return custom;
    }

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
