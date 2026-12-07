import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ExchangeMetadataSnapshot,
  type NormalizedTickEvent,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from '@arb/contracts';
import { Redis } from 'ioredis';
import { ArbitrageCalculatorService } from '../../domain/arbitrage-calculator.service.js';
import { RouteEvaluatorService } from '../../domain/route-evaluator.service.js';
import { VwapDepthCalculatorService } from '../../domain/vwap-depth-calculator.service.js';
import { EnrichDepthUseCase } from '../../application/enrich-depth.use-case.js';
import { EvaluatePairOpportunitiesUseCase } from '../../application/evaluate-pair-opportunities.use-case.js';
import { RedisMarketStateReaderAdapter } from './redis-market-state-reader.adapter.js';
import { RedisOpportunityPublisherAdapter } from './redis-opportunity-publisher.adapter.js';
import { RedisTickSubscriberAdapter } from './redis-tick-subscriber.adapter.js';

const redisUrl = process.env['REDIS_URL'];

describe.skipIf(!redisUrl)('Arbitrage Engine Redis Integration', () => {
  let redis: Redis;
  let sub: Redis;

  beforeAll(async () => {
    redis = new Redis(redisUrl!, { lazyConnect: true, maxRetriesPerRequest: 1 });
    redis.on('error', () => {});
    sub = new Redis(redisUrl!, { lazyConnect: true, maxRetriesPerRequest: 1 });
    sub.on('error', () => {});
    await Promise.all([redis.connect(), sub.connect()]);
  });

  afterAll(async () => {
    await Promise.all([sub.quit(), redis.quit()]);
  });

  it('evaluates ticks from Redis hashes and publishes opportunities via Pub/Sub', async () => {
    const nowMs = Date.now();
    const okxTick: NormalizedTickEvent = {
      exchange: 'okx',
      pair: 'ENS-USDT',
      bid: 9.95,
      ask: 10.0,
      bidQty: 50,
      askQty: 50,
      volume24hUsd: 400_000,
      source: 'ws_direct',
      timestampMs: nowMs,
    };
    const gateTick: NormalizedTickEvent = {
      exchange: 'gateio',
      pair: 'ENS-USDT',
      bid: 10.5,
      ask: 10.55,
      bidQty: 50,
      askQty: 50,
      volume24hUsd: 900_000,
      source: 'ws_direct',
      timestampMs: nowMs,
    };
    const okxMeta: ExchangeMetadataSnapshot = {
      exchange: 'okx',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: false,
      networks: [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.1,
          minWithdraw: 0.01,
          confirmations: 12,
        },
      ],
      updatedAtMs: nowMs,
    };
    const gateMeta: ExchangeMetadataSnapshot = {
      ...okxMeta,
      exchange: 'gateio',
    };

    await redis.hset(REDIS_KEYS.TICK_HASH('okx'), 'ENS-USDT', JSON.stringify(okxTick));
    await redis.hset(REDIS_KEYS.TICK_HASH('gateio'), 'ENS-USDT', JSON.stringify(gateTick));
    await redis.hset(REDIS_KEYS.METADATA_HASH('okx'), 'ENS', JSON.stringify(okxMeta));
    await redis.hset(REDIS_KEYS.METADATA_HASH('gateio'), 'ENS', JSON.stringify(gateMeta));

    const marketReader = new RedisMarketStateReaderAdapter(redis);
    const publisher = new RedisOpportunityPublisherAdapter(redis);
    const evaluator = new EvaluatePairOpportunitiesUseCase(
      marketReader,
      new RouteEvaluatorService(),
      new ArbitrageCalculatorService({
        referenceNotionalUsd: 1000,
        defaultTakerRate: 0.001,
        defaultWithdrawalUsd: 5,
      }),
      new EnrichDepthUseCase({ getOrderBook: async () => null }, new VwapDepthCalculatorService(), {
        enabled: false,
        bandsUsd: [1000],
        topN: 5,
        timeoutMs: 100,
        cacheTtlMs: 20_000,
        nowMs: () => Date.now(),
        exchangeLimits: {},
      }),
      publisher,
      { debounceMs: 20, nowMs: () => Date.now() },
    );

    const tickSub = new RedisTickSubscriberAdapter(sub, (pair) => evaluator.schedulePair(pair));
    await tickSub.start();

    await redis.publish(REDIS_CHANNELS.TICK_UPDATES, JSON.stringify(gateTick));
    await new Promise((r) => setTimeout(r, 80));

    const cachedRaw = await redis.hget(REDIS_KEYS.OPPORTUNITIES_HASH, 'ENS-USDT:okx:gateio');
    expect(cachedRaw).toBeTruthy();
    const cached = JSON.parse(cachedRaw!) as { pair: string; executable: boolean };
    expect(cached.pair).toBe('ENS-USDT');
    expect(cached.executable).toBe(true);

    evaluator.stop();
    await tickSub.stop();
  });
});
