import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeMetadataSnapshot, REDIS_KEYS } from '@arb/contracts';
import { createPrismaClient } from '@arb/database';
import { PrismaMetadataRepository } from './persistence/prisma-metadata.repository.js';
import { RedisMetadataCacheAdapter } from './redis/redis-metadata-cache.adapter.js';

const hasInfra = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);

describe.skipIf(!hasInfra)('Metadata Postgres + Redis integration', () => {
  let prisma: ReturnType<typeof createPrismaClient>;
  let redis: Redis;
  let repository: PrismaMetadataRepository;
  let cache: RedisMetadataCacheAdapter;

  const testExchange = 'cryptocom' as const;
  const testCoin = 'TESTMETA';

  const sampleSnapshot: ExchangeMetadataSnapshot = {
    exchange: testExchange,
    coin: testCoin,
    takerFeeRate: 0.001,
    estimated: false,
    networks: [
      {
        network: 'ERC20',
        rawNetwork: 'ETH',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 4.2,
        minWithdraw: 10,
        confirmations: 12,
      },
    ],
    updatedAtMs: Date.now(),
  };

  beforeAll(async () => {
    if (!hasInfra) {
      return;
    }
    prisma = createPrismaClient();
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { lazyConnect: true });
    redis.on('error', () => {});
    repository = new PrismaMetadataRepository(prisma);
    cache = new RedisMetadataCacheAdapter(redis);
    await Promise.all([prisma.$connect(), redis.connect()]);
  });

  afterAll(async () => {
    if (!hasInfra || !prisma || !redis) {
      return;
    }
    await prisma.exchangeCoinMetadata.deleteMany({
      where: { exchange: testExchange, coin: testCoin },
    });
    await redis.hdel(REDIS_KEYS.METADATA_HASH(testExchange), testCoin);
    await redis.del(REDIS_KEYS.FX_USDT_BRL);
    await Promise.all([redis.quit(), prisma.$disconnect()]);
  });

  it('upserts ExchangeCoinMetadata in Postgres and caches in Redis', async () => {
    await repository.upsertExchangeMetadata(testExchange, [sampleSnapshot]);
    const persisted = await repository.findByExchange(testExchange);
    const found = persisted.find((s) => s.coin === testCoin);

    expect(found).toBeDefined();
    expect(found?.takerFeeRate).toBe(0.001);
    expect(found?.networks[0]?.network).toBe('ERC20');

    await cache.setExchangeMetadata(testExchange, [sampleSnapshot]);
    const cached = await cache.getExchangeMetadata(testExchange);
    const cachedCoin = cached.find((s) => s.coin === testCoin);

    expect(cachedCoin).toEqual(sampleSnapshot);

    const fxQuote = {
      pair: 'USDT-BRL' as const,
      rate: 5.75,
      source: 'awesomeapi' as const,
      updatedAtMs: Date.now(),
    };
    await cache.setFxRate(fxQuote);
    const cachedFx = await cache.getFxRate();
    expect(cachedFx).toEqual(fxQuote);
  });
});
