import { z } from 'zod';
import { Redis } from 'ioredis';
import { attachDailyFileLogging, loadEnv } from '@arb/config';
import { REDIS_KEYS } from '@arb/contracts';
import { EXCHANGE_IDS, type Logger } from '@arb/domain';
import {
  type ExchangeAdapterBundle,
  ExchangeIngestionOrchestrator,
} from './application/exchange-ingestion-orchestrator.js';
import { createWsConnector } from './infra/ws/index.js';
import { CcxtRestFallbackAdapter } from './infra/failover/ccxt-rest-fallback.adapter.js';
import { DirectRestFallbackAdapter } from './infra/failover/direct-rest-fallback.adapter.js';
import {
  computeMockBidAsk,
  DEFAULT_MOCK_PAIRS,
  DeterministicFeedAdapter,
} from './infra/mock/deterministic-feed.adapter.js';
import { RedisTickPublisherAdapter } from './infra/redis/redis-tick-publisher.adapter.js';

const IngestionEnvSchema = z.object({
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  INGESTION_MODE: z.enum(['live', 'mock']).default('live'),
});

const consoleLogger: Logger = {
  debug: (msg, meta) => console.debug(JSON.stringify({ level: 'debug', msg, ...meta })),
  info: (msg, meta) => console.info(JSON.stringify({ level: 'info', msg, ...meta })),
  warn: (msg, meta) => console.warn(JSON.stringify({ level: 'warn', msg, ...meta })),
  error: (msg, meta) => console.error(JSON.stringify({ level: 'error', msg, ...meta })),
};

const MOCK_SEED_REFRESH_MS = 60_000;
const MOCK_BOOK_TTL_SECONDS = 300;
const MOCK_LEVEL_COUNT = 10;
const MOCK_LEVEL_NOTIONAL_USD = 4_000;

export function assertIngestionModeAllowed(
  mode: 'live' | 'mock',
  nodeEnv = process.env.NODE_ENV,
): void {
  const normalizedEnv = (nodeEnv ?? '').trim().toLowerCase();
  if (mode === 'mock' && normalizedEnv === 'production') {
    throw new Error('INGESTION_MODE=mock is not allowed when NODE_ENV=production');
  }
}

export async function seedMockRedisState(redis: Redis): Promise<void> {
  const nowMs = Date.now();
  const pipeline = redis.pipeline();

  pipeline.set(
    REDIS_KEYS.FX_USDT_BRL,
    JSON.stringify({ rate: 5.75, source: 'mock', updatedAtMs: nowMs }),
    'EX',
    MOCK_BOOK_TTL_SECONDS,
  );

  EXCHANGE_IDS.forEach((exchange, exchangeIndex) => {
    for (const seed of DEFAULT_MOCK_PAIRS) {
      const coin = seed.pair.split('-')[0]!;
      const withdrawEnabled = !(exchange === 'binance' && coin === 'XRP');
      const withdrawFee = Number((1.0 / seed.basePrice).toFixed(6));

      pipeline.hset(
        REDIS_KEYS.METADATA_HASH(exchange),
        coin,
        JSON.stringify({
          exchange,
          coin,
          takerFeeRate: 0.001,
          estimated: false,
          updatedAtMs: nowMs,
          networks: [
            {
              network: 'ERC20',
              rawNetwork: 'ETH',
              depositEnabled: true,
              withdrawEnabled,
              withdrawFee,
              minWithdraw: 0.01,
              confirmations: 12,
            },
            {
              network: 'ARBITRUM',
              rawNetwork: 'ARB',
              depositEnabled: true,
              withdrawEnabled,
              withdrawFee: Number((withdrawFee * 0.2).toFixed(6)),
              minWithdraw: 0.01,
              confirmations: 12,
            },
          ],
        }),
      );

      const { bid, ask } = computeMockBidAsk(seed.basePrice, exchangeIndex, seed.pair, 0);
      const asks: Array<[number, number]> = [];
      const bids: Array<[number, number]> = [];
      for (let i = 0; i < MOCK_LEVEL_COUNT; i += 1) {
        const askPrice = Number((ask * (1 + i * 0.0002)).toFixed(6));
        const bidPrice = Number((bid * (1 - i * 0.0002)).toFixed(6));
        asks.push([askPrice, Number((MOCK_LEVEL_NOTIONAL_USD / askPrice).toFixed(6))]);
        bids.push([bidPrice, Number((MOCK_LEVEL_NOTIONAL_USD / bidPrice).toFixed(6))]);
      }

      pipeline.set(
        REDIS_KEYS.ORDERBOOK(exchange, seed.pair),
        JSON.stringify({
          exchange,
          pair: seed.pair,
          asks,
          bids,
          rawAsksCount: MOCK_LEVEL_COUNT,
          rawBidsCount: MOCK_LEVEL_COUNT,
          fetchedAtMs: nowMs,
        }),
        'EX',
        MOCK_BOOK_TTL_SECONDS,
      );
    }
  });

  const results = await pipeline.exec();
  if (results === null) {
    throw new Error('Mock seed pipeline.exec() returned null (connection lost)');
  }
  for (const [err] of results) {
    if (err) {
      throw err;
    }
  }
}

async function bootstrap(): Promise<void> {
  const logHandle = attachDailyFileLogging('ingestion');
  const env = loadEnv(IngestionEnvSchema);
  assertIngestionModeAllowed(env.INGESTION_MODE);
  const publisher = new RedisTickPublisherAdapter(env.REDIS_URL);
  const isMock = env.INGESTION_MODE === 'mock';

  let mockSeedRedis: Redis | undefined;
  let mockSeedTimer: ReturnType<typeof setInterval> | undefined;

  if (isMock) {
    mockSeedRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
    mockSeedRedis.on('error', (err) => {
      consoleLogger.warn('Mock seed Redis error', { error: err.message });
    });
    await seedMockRedisState(mockSeedRedis);
    mockSeedTimer = setInterval(() => {
      void seedMockRedisState(mockSeedRedis!).catch((err) => {
        consoleLogger.warn('Failed to refresh mock Redis seed', {
          error: (err as Error).message,
        });
      });
    }, MOCK_SEED_REFRESH_MS);
    mockSeedTimer.unref?.();
  }

  const bundles: ExchangeAdapterBundle[] = EXCHANGE_IDS.map((exchange) => {
    if (isMock) {
      return {
        exchange,
        primary: new DeterministicFeedAdapter(exchange),
      };
    }
    return {
      exchange,
      primary: createWsConnector(exchange),
      ccxtFallback: new CcxtRestFallbackAdapter(exchange),
      directFallback: new DirectRestFallbackAdapter(exchange),
    };
  });

  const orchestrator = new ExchangeIngestionOrchestrator({
    bundles,
    publisher,
    healthReporter: publisher,
    logger: consoleLogger,
    options: {
      enableFailover: !isMock,
    },
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    consoleLogger.info('Shutting down ingestion service', { signal });
    if (mockSeedTimer) {
      clearInterval(mockSeedTimer);
    }
    try {
      await orchestrator.stop();
    } catch (err) {
      consoleLogger.warn('Failed to stop orchestrator cleanly', {
        error: (err as Error).message,
      });
    }
    if (mockSeedRedis) {
      try {
        if (mockSeedRedis.status === 'ready') {
          await mockSeedRedis.quit();
        } else {
          mockSeedRedis.disconnect();
        }
      } catch (err) {
        consoleLogger.warn('Failed to close mock seed Redis cleanly', {
          error: (err as Error).message,
        });
      }
    }
    logHandle.dispose();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  consoleLogger.info('Starting market ingestion service', {
    mode: env.INGESTION_MODE,
    exchanges: EXCHANGE_IDS.length,
  });
  await orchestrator.start();
}

if (!process.env.VITEST) {
  void bootstrap();
}
