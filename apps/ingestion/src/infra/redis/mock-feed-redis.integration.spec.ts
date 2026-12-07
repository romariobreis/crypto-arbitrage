import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import {
  ExchangeHealthSchema,
  NormalizedTickEventSchema,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from '@arb/contracts';
import { ExchangeIngestionOrchestrator } from '../../application/exchange-ingestion-orchestrator.js';
import { DeterministicFeedAdapter } from '../mock/deterministic-feed.adapter.js';
import { RedisTickPublisherAdapter } from './redis-tick-publisher.adapter.js';

const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://localhost:6379';

describe('RedisTickPublisherAdapter + DeterministicFeed integration', () => {
  let redis: Redis;
  let subRedis: Redis;

  beforeAll(async () => {
    redis = new Redis(REDIS_URL, { lazyConnect: true });
    subRedis = new Redis(REDIS_URL, { lazyConnect: true });
    await redis.connect();
    await subRedis.connect();
  });

  afterAll(async () => {
    await subRedis.quit();
    await redis.quit();
  });

  it('publishes DeterministicFeed ticks to arb:cache:ticks:{exchange}, arb:ticks, and arb:health:{exchange}', async () => {
    const receivedPubSub: string[] = [];
    await subRedis.subscribe(REDIS_CHANNELS.TICK_UPDATES);
    subRedis.on('message', (_channel, message) => {
      receivedPubSub.push(message);
    });

    const publisher = new RedisTickPublisherAdapter(redis);
    const orchestrator = new ExchangeIngestionOrchestrator({
      bundles: [
        {
          exchange: 'binance',
          primary: new DeterministicFeedAdapter('binance', { intervalMs: 500 }),
        },
      ],
      publisher,
      healthReporter: publisher,
      options: {
        enableFailover: false,
        checkIntervalMs: 500,
      },
    });

    await orchestrator.start();
    await orchestrator.runHealthAndFailoverTick();
    // Allow Pub/Sub delivery
    await new Promise((resolve) => setTimeout(resolve, 150));
    await orchestrator.stop();

    const cachedRaw = await redis.hget(REDIS_KEYS.TICK_HASH('binance'), 'BTC-USDT');
    expect(cachedRaw).not.toBeNull();
    const cachedTick = NormalizedTickEventSchema.parse(JSON.parse(cachedRaw!));
    expect(cachedTick.exchange).toBe('binance');
    expect(cachedTick.pair).toBe('BTC-USDT');

    const healthRaw = await redis.get(REDIS_KEYS.EXCHANGE_HEALTH('binance'));
    expect(healthRaw).not.toBeNull();
    const health = ExchangeHealthSchema.parse(JSON.parse(healthRaw!));
    expect(health.exchange).toBe('binance');
    expect(health.status).toBe('healthy');

    expect(receivedPubSub.length).toBeGreaterThanOrEqual(1);
    const pubSubTick = NormalizedTickEventSchema.parse(JSON.parse(receivedPubSub[0]!));
    expect(pubSubTick.exchange).toBe('binance');
  });
});
