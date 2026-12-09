import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  type ExchangeHealth,
  ExchangeHealthSchema,
  type ExchangeMetadataSnapshot,
  ExchangeMetadataSnapshotSchema,
  type OpportunityEvent,
  OpportunityEventSchema,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from '@arb/contracts';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { type Redis } from 'ioredis';
import { z } from 'zod';
import { RedisService } from '../../../../common/redis/redis.service.js';
import {
  type CachedOrderBook,
  type ExchangeHealthPort,
  type FxRatePort,
  type OpportunityCachePort,
  type OpportunityStreamHubPort,
  type OpportunityUpdateMessage,
  type OrderBookReaderPort,
} from '../../domain/ports/arbitrage-ports.js';

const CachedOrderBookSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  pair: z.string().min(1),
  asks: z.array(z.tuple([z.number().positive(), z.number().positive()])),
  bids: z.array(z.tuple([z.number().positive(), z.number().positive()])),
  rawAsksCount: z.number().int().nonnegative().optional(),
  rawBidsCount: z.number().int().nonnegative().optional(),
  fetchedAtMs: z.number().int().positive(),
});

const FxRateSchema = z.object({
  rate: z.number().positive(),
  source: z.string().min(1),
  updatedAtMs: z.number().int().positive(),
});

const OpportunityUpdateMessageSchema = z.object({
  pair: z.string().min(1),
  opportunities: z.array(OpportunityEventSchema),
  removedIds: z.array(z.string()),
  updatedAtMs: z.number().int().positive(),
});

@Injectable()
export class RedisArbitrageAdapter
  implements
    OpportunityCachePort,
    OrderBookReaderPort,
    ExchangeHealthPort,
    FxRatePort,
    OpportunityStreamHubPort,
    OnModuleDestroy
{
  private subscriber: Redis | null = null;
  private subscriberReadyPromise: Promise<void> | null = null;
  private readonly listeners = new Set<(msg: OpportunityUpdateMessage) => void>();
  private readonly reconnectListeners = new Set<() => void>();
  private hasConnectedOnce = false;
  private destroyed = false;

  constructor(
    @Inject(RedisService)
    private readonly redisService: RedisService,
  ) {}

  private async ensureConnected(): Promise<Redis> {
    if (this.redisService.client.status === 'wait') {
      await this.redisService.client.connect();
    }
    return this.redisService.client;
  }

  async listOpportunities(): Promise<OpportunityEvent[]> {
    const client = await this.ensureConnected();
    const rawMap = await client.hgetall(REDIS_KEYS.OPPORTUNITIES_HASH);
    const items: OpportunityEvent[] = [];

    for (const raw of Object.values(rawMap)) {
      try {
        const parsed = OpportunityEventSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          items.push(parsed.data);
        }
      } catch {
        // Ignore malformed entry
      }
    }
    return items;
  }

  async getOpportunityById(id: string): Promise<OpportunityEvent | null> {
    const client = await this.ensureConnected();
    const raw = await client.hget(REDIS_KEYS.OPPORTUNITIES_HASH, id);
    if (!raw) return null;
    try {
      const parsed = OpportunityEventSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async getCoinMetadata(
    exchange: ExchangeId,
    coin: string,
  ): Promise<ExchangeMetadataSnapshot | null> {
    const client = await this.ensureConnected();
    const raw = await client.hget(REDIS_KEYS.METADATA_HASH(exchange), coin.toUpperCase());
    if (!raw) return null;
    try {
      const parsed = ExchangeMetadataSnapshotSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async getOrderBook(exchange: ExchangeId, pair: string): Promise<CachedOrderBook | null> {
    const client = await this.ensureConnected();
    const raw = await client.get(REDIS_KEYS.ORDERBOOK(exchange, pair.toUpperCase()));
    if (!raw) return null;
    try {
      const parsed = CachedOrderBookSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async listExchangeHealth(): Promise<ExchangeHealth[]> {
    const client = await this.ensureConnected();
    const pipeline = client.pipeline();
    for (const exchange of EXCHANGE_IDS) {
      pipeline.get(REDIS_KEYS.EXCHANGE_HEALTH(exchange));
    }

    const results = await pipeline.exec();
    if (!results) return [];

    const healthList: ExchangeHealth[] = [];
    for (const [err, raw] of results) {
      if (err || typeof raw !== 'string') continue;
      try {
        const parsed = ExchangeHealthSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          healthList.push(parsed.data);
        }
      } catch {
        // Ignore malformed health entry
      }
    }
    return healthList;
  }

  async getUsdtBrlRate(): Promise<{ rate: number; source: string; updatedAtMs: number } | null> {
    const client = await this.ensureConnected();
    const raw = await client.get(REDIS_KEYS.FX_USDT_BRL);
    if (!raw) return null;
    try {
      const parsed = FxRateSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  subscribe(
    listener: (msg: OpportunityUpdateMessage) => void,
    onReconnect?: () => void,
  ): () => void {
    this.listeners.add(listener);
    if (onReconnect) {
      this.reconnectListeners.add(onReconnect);
    }
    void this.ensureSubscriberStarted();
    return () => {
      this.listeners.delete(listener);
      if (onReconnect) {
        this.reconnectListeners.delete(onReconnect);
      }
    };
  }

  private async ensureSubscriberStarted(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    if (this.subscriberReadyPromise) {
      return this.subscriberReadyPromise;
    }

    this.subscriberReadyPromise = (async () => {
      const sub = this.redisService.client.duplicate({
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      sub.on('error', (err) => {
        console.error('[RedisArbitrageSubscriber] error:', err.message);
      });
      sub.on('ready', () => {
        if (this.hasConnectedOnce) {
          for (const cb of [...this.reconnectListeners]) {
            try {
              cb();
            } catch {
              // Isolate reconnect callback failures
            }
          }
        }
        this.hasConnectedOnce = true;
      });
      sub.on('message', (channel, raw) => {
        if (channel !== REDIS_CHANNELS.OPPORTUNITY_UPDATES) return;
        let parsedData: OpportunityUpdateMessage;
        try {
          const parsed = OpportunityUpdateMessageSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          parsedData = parsed.data;
        } catch {
          return;
        }

        for (const listener of [...this.listeners]) {
          try {
            listener(parsedData);
          } catch {
            // Isolate individual listener failures
          }
        }
      });

      try {
        await sub.connect();
        await sub.subscribe(REDIS_CHANNELS.OPPORTUNITY_UPDATES);
      } catch (err) {
        sub.disconnect();
        throw err;
      }

      if (this.destroyed) {
        sub.disconnect();
        return;
      }

      this.subscriber = sub;
    })().catch((err) => {
      console.error('[RedisArbitrageSubscriber] failed to start:', (err as Error).message);
      this.subscriber = null;
      this.subscriberReadyPromise = null;
    });

    return this.subscriberReadyPromise;
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    this.listeners.clear();
    this.reconnectListeners.clear();
    if (!this.subscriber) return;
    const sub = this.subscriber;
    this.subscriber = null;
    try {
      if (sub.status === 'ready') {
        await sub.unsubscribe(REDIS_CHANNELS.OPPORTUNITY_UPDATES);
        await sub.quit();
      } else {
        sub.disconnect();
      }
    } catch {
      sub.disconnect();
    }
  }
}
