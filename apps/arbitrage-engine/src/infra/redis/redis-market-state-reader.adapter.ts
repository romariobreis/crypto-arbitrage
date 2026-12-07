import {
  type ExchangeMetadataSnapshot,
  ExchangeMetadataSnapshotSchema,
  type NormalizedTickEvent,
  NormalizedTickEventSchema,
  REDIS_KEYS,
} from '@arb/contracts';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { type Redis } from 'ioredis';
import { type MarketStateReaderPort } from '../../domain/ports/market-state-reader.port.js';

export class RedisMarketStateReaderAdapter implements MarketStateReaderPort {
  constructor(private readonly redis: Redis) {}

  async getTicksForPair(pair: string): Promise<NormalizedTickEvent[]> {
    const pipeline = this.redis.pipeline();
    for (const exchange of EXCHANGE_IDS) {
      pipeline.hget(REDIS_KEYS.TICK_HASH(exchange), pair);
    }

    const results = await pipeline.exec();
    if (!results) {
      throw new Error(`Redis pipeline returned null while reading ticks for ${pair}`);
    }

    const ticks: NormalizedTickEvent[] = [];
    for (const [err, raw] of results) {
      if (err) {
        throw err;
      }
      if (typeof raw !== 'string') continue;
      try {
        const parsed = NormalizedTickEventSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          ticks.push(parsed.data);
        }
      } catch {
        // Ignore malformed cache entries
      }
    }
    return ticks;
  }

  async getMetadata(exchange: ExchangeId, coin: string): Promise<ExchangeMetadataSnapshot | null> {
    try {
      const raw = await this.redis.hget(REDIS_KEYS.METADATA_HASH(exchange), coin);
      if (!raw) return null;
      const parsed = ExchangeMetadataSnapshotSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}
