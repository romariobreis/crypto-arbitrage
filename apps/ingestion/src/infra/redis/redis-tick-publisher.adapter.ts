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
  }

  async publishTick(tick: NormalizedTickEvent): Promise<void> {
    const validated = NormalizedTickEventSchema.parse(tick);
    const payload = JSON.stringify(validated);

    const pipeline = this.redis.pipeline();
    pipeline.hset(REDIS_KEYS.TICK_HASH(validated.exchange), validated.pair, payload);
    pipeline.publish(REDIS_CHANNELS.TICK_UPDATES, payload);
    const results = await pipeline.exec();

    if (results) {
      for (const [err] of results) {
        if (err) {
          throw err;
        }
      }
    }
  }

  async reportHealth(health: ExchangeHealth): Promise<void> {
    const validated = ExchangeHealthSchema.parse(health);
    await this.redis.set(
      REDIS_KEYS.EXCHANGE_HEALTH(validated.exchange),
      JSON.stringify(validated),
    );
  }

  async close(): Promise<void> {
    if (this.ownsConnection) {
      await this.redis.quit();
    }
  }
}
