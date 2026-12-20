import { attachDailyFileLogging, loadEnv } from '@arb/config';
import { createPrismaClient } from '@arb/database';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { EnrichDepthUseCase } from './application/enrich-depth.use-case.js';
import { EvaluatePairOpportunitiesUseCase } from './application/evaluate-pair-opportunities.use-case.js';
import { ArbitrageCalculatorService } from './domain/arbitrage-calculator.service.js';
import { RouteEvaluatorService } from './domain/route-evaluator.service.js';
import { VwapDepthCalculatorService } from './domain/vwap-depth-calculator.service.js';
import { CcxtOrderBookAdapter } from './infra/orderbook/ccxt-orderbook.adapter.js';
import { EXCHANGE_BOOK_LEVEL_LIMITS } from './infra/orderbook/exchange-book-limits.js';
import { PrismaSnapshotRepository } from './infra/persistence/prisma-snapshot.repository.js';
import { RedisMarketStateReaderAdapter } from './infra/redis/redis-market-state-reader.adapter.js';
import { RedisOpportunityPublisherAdapter } from './infra/redis/redis-opportunity-publisher.adapter.js';
import { RedisTickSubscriberAdapter } from './infra/redis/redis-tick-subscriber.adapter.js';

const STALE_SWEEP_INTERVAL_MS = 15_000;

const EngineEnvSchema = z.object({
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  DATABASE_URL: z.string().optional(),
  DEPTH_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),
  DEPTH_BANDS_USD: z.string().default('1000,5000,10000'),
  DEPTH_TOP_N: z.coerce.number().int().nonnegative().default(5),
  DEPTH_ENRICH_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  REFERENCE_NOTIONAL_USD: z.coerce.number().positive().default(1000),
  DEFAULT_TAKER_RATE: z.coerce.number().nonnegative().default(0.001),
  DEFAULT_WITHDRAWAL_USD: z.coerce.number().nonnegative().default(5.0),
  ENGINE_DEBOUNCE_MS: z.coerce.number().int().min(50).max(2000).default(175),
  ENABLE_SNAPSHOT_PERSISTENCE: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),
});

function parseBands(raw: string): number[] {
  const parsed = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const unique = [...new Set(parsed)].sort((a, b) => a - b).slice(0, 8);
  return unique.length > 0 ? unique : [1000, 5000, 10000];
}

async function bootstrap(): Promise<void> {
  const logHandle = attachDailyFileLogging('arbitrage-engine');
  const env = loadEnv(EngineEnvSchema);

  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
  redis.on('error', (err) => {
    console.error('[EngineRedis] error:', err.message);
  });

  const subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  subscriber.on('error', (err) => {
    console.error('[EngineRedisSub] error:', err.message);
  });

  const marketReader = new RedisMarketStateReaderAdapter(redis);
  const orderBookProvider = new CcxtOrderBookAdapter(redis);
  const publisher = new RedisOpportunityPublisherAdapter(redis);
  await publisher.reconcileOnStart();

  const enrichDepth = new EnrichDepthUseCase(orderBookProvider, new VwapDepthCalculatorService(), {
    enabled: env.DEPTH_ENABLED,
    bandsUsd: parseBands(env.DEPTH_BANDS_USD),
    topN: env.DEPTH_TOP_N,
    timeoutMs: env.DEPTH_ENRICH_TIMEOUT_MS,
    cacheTtlMs: 20_000,
    nowMs: () => Date.now(),
    exchangeLimits: EXCHANGE_BOOK_LEVEL_LIMITS,
  });

  const evaluator = new EvaluatePairOpportunitiesUseCase(
    marketReader,
    new RouteEvaluatorService(),
    new ArbitrageCalculatorService({
      referenceNotionalUsd: env.REFERENCE_NOTIONAL_USD,
      defaultTakerRate: env.DEFAULT_TAKER_RATE,
      defaultWithdrawalUsd: env.DEFAULT_WITHDRAWAL_USD,
    }),
    enrichDepth,
    publisher,
    { debounceMs: env.ENGINE_DEBOUNCE_MS, nowMs: () => Date.now() },
  );

  const tickSubscriber = new RedisTickSubscriberAdapter(subscriber, (pair) => {
    evaluator.schedulePair(pair);
  });

  await tickSubscriber.start();

  const sweepTimer = setInterval(() => {
    void evaluator.sweepStalePairs().catch((err) => {
      console.warn('[StaleSweep] error:', err instanceof Error ? err.message : String(err));
    });
  }, STALE_SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();

  let snapshotTimer: ReturnType<typeof setInterval> | undefined;
  let prisma: ReturnType<typeof createPrismaClient> | undefined;

  if (env.ENABLE_SNAPSHOT_PERSISTENCE && env.DATABASE_URL) {
    prisma = createPrismaClient();
    const snapshotRepo = new PrismaSnapshotRepository(prisma);
    snapshotTimer = setInterval(() => {
      const opps = evaluator.getAllActiveOpportunities();
      void snapshotRepo.saveSnapshots(opps).catch((err) => {
        console.error('[SnapshotPersistence] error:', (err as Error).message);
      });
    }, 60_000);
  }

  console.log('[ArbitrageEngine] running');

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(sweepTimer);
    if (snapshotTimer) clearInterval(snapshotTimer);
    evaluator.stop();
    try {
      await tickSubscriber.stop();
    } catch (err) {
      console.error('[ArbitrageEngine] tickSubscriber.stop error:', (err as Error).message);
    }
    try {
      if (subscriber.status === 'ready') {
        await subscriber.quit();
      } else {
        subscriber.disconnect();
      }
    } catch (err) {
      console.error('[ArbitrageEngine] subscriber shutdown error:', (err as Error).message);
    }
    try {
      if (redis.status === 'ready') {
        await redis.quit();
      } else {
        redis.disconnect();
      }
    } catch (err) {
      console.error('[ArbitrageEngine] redis shutdown error:', (err as Error).message);
    }
    if (prisma) {
      try {
        await prisma.$disconnect();
      } catch (err) {
        console.error('[ArbitrageEngine] prisma.$disconnect error:', (err as Error).message);
      }
    }
    logHandle.dispose();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void bootstrap();
