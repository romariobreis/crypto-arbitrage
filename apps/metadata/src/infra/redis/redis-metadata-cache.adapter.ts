import { type Redis } from 'ioredis';
import {
  type ExchangeMetadataSnapshot,
  ExchangeMetadataSnapshotSchema,
  REDIS_KEYS,
} from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type FxRateQuote } from '../../domain/ports/fx-rate-source.port.js';
import { type MetadataCachePort } from '../../domain/ports/metadata-repository.port.js';

export class RedisMetadataCacheAdapter implements MetadataCachePort {
  constructor(private readonly redis: Redis) {}

  async setExchangeMetadata(
    exchange: ExchangeId,
    snapshots: readonly ExchangeMetadataSnapshot[],
  ): Promise<void> {
    if (snapshots.length === 0) {
      return;
    }

    const key = REDIS_KEYS.METADATA_HASH(exchange);
    const fields: Record<string, string> = {};
    for (const snapshot of snapshots) {
      fields[snapshot.coin] = JSON.stringify(snapshot);
    }

    const tx = this.redis.multi();
    tx.del(key);
    tx.hset(key, fields);
    const results = await tx.exec();
    if (!results) {
      throw new Error(`Redis MULTI transaction aborted for ${key}`);
    }
    for (const [err] of results) {
      if (err) {
        throw err;
      }
    }
  }

  async getExchangeMetadata(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]> {
    const key = REDIS_KEYS.METADATA_HASH(exchange);
    const rawMap = await this.redis.hgetall(key);
    const snapshots: ExchangeMetadataSnapshot[] = [];

    for (const rawValue of Object.values(rawMap)) {
      try {
        const parsedJson: unknown = JSON.parse(rawValue);
        const result = ExchangeMetadataSnapshotSchema.safeParse(parsedJson);
        if (result.success) {
          snapshots.push(result.data);
        }
      } catch {
        // Ignore malformed cache entries
      }
    }

    return snapshots;
  }

  async setFxRate(quote: FxRateQuote): Promise<void> {
    await this.redis.set(REDIS_KEYS.FX_USDT_BRL, JSON.stringify(quote));
  }

  async getFxRate(): Promise<FxRateQuote | null> {
    const raw = await this.redis.get(REDIS_KEYS.FX_USDT_BRL);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as FxRateQuote;
      if (
        parsed &&
        parsed.pair === 'USDT-BRL' &&
        typeof parsed.rate === 'number' &&
        typeof parsed.updatedAtMs === 'number'
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }
}
