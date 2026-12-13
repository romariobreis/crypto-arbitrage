import { Redis } from 'ioredis';
import {
  type ExchangeHealth,
  ExchangeHealthSchema,
  type NormalizedTickEvent,
  NormalizedTickEventSchema,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from '@arb/contracts';
import { type TickPublisherPort } from '../../domain/ports/tick-publisher.port.js';
import { type HealthReporterPort } from '../../domain/ports/health-reporter.port.js';

const BATCH_CHUNK_SIZE = 200;

export class RedisTickPublisherAdapter implements TickPublisherPort, HealthReporterPort {
  private readonly redis: Redis;
  private readonly ownsConnection: boolean;

  constructor(redisOrUrl: Redis | string) {
    if (typeof redisOrUrl === 'string') {
      this.redis = new Redis(redisOrUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: false,
      });
      this.ownsConnection = true;
    } else {
      this.redis = redisOrUrl;
      this.ownsConnection = false;
    }

    this.redis.on('error', (err) => {
      console.error('[RedisTickPublisher] error:', err.message);
    });
  }

  async publishTick(tick: NormalizedTickEvent): Promise<void> {
    await this.publishBatch([tick]);
  }

  async publishBatch(ticks: NormalizedTickEvent[]): Promise<void> {
    if (ticks.length === 0) {
      return;
    }

    for (let i = 0; i < ticks.length; i += BATCH_CHUNK_SIZE) {
      const chunk = ticks.slice(i, i + BATCH_CHUNK_SIZE);
      const pipeline = this.redis.pipeline();

      for (const tick of chunk) {
        const validated = NormalizedTickEventSchema.parse(tick);
        const payload = JSON.stringify(validated);
        pipeline.hset(REDIS_KEYS.TICK_HASH(validated.exchange), validated.pair, payload);
        pipeline.publish(REDIS_CHANNELS.TICK_UPDATES, payload);
      }

      const results = await pipeline.exec();
      if (results === null) {
        throw new Error('Tick batch pipeline.exec() returned null (connection lost)');
      }
      for (const [err] of results) {
        if (err) {
          throw err;
        }
      }
    }
  }

  async reportHealth(health: ExchangeHealth): Promise<void> {
    const validated = ExchangeHealthSchema.parse(health);
    await this.redis.set(REDIS_KEYS.EXCHANGE_HEALTH(validated.exchange), JSON.stringify(validated));
  }

  async close(): Promise<void> {
    if (this.ownsConnection) {
      if (this.redis.status === 'ready') {
        try {
          await this.redis.quit();
        } catch {
          this.redis.disconnect();
        }
      } else {
        this.redis.disconnect();
      }
    }
  }
}
