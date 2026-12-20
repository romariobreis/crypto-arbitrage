import { Redis } from 'ioredis';
import { z } from 'zod';
import { attachDailyFileLogging, loadEnv } from '@arb/config';
import { createPrismaClient } from '@arb/database';
import { type Clock, type Logger } from '@arb/domain';
import {
  DEFAULT_METADATA_SYNC_INTERVAL_MS,
  SyncExchangeMetadataUseCase,
} from './application/sync-exchange-metadata.use-case.js';
import {
  DEFAULT_FX_SYNC_INTERVAL_MS,
  SyncFxRateUseCase,
} from './application/sync-fx-rate.use-case.js';
import { NetworkNormalizerService } from './domain/services/network-normalizer.service.js';
import { CcxtMetadataAdapter } from './infra/ccxt/ccxt-metadata.adapter.js';
import {
  ConservativeFallbackTable,
  DEFAULT_TAKER_RATE,
  DEFAULT_WITHDRAWAL_USD,
} from './infra/ccxt/conservative-fallback.table.js';
import { AwesomeApiFxAdapter } from './infra/fx/awesomeapi-fx.adapter.js';
import { PrismaMetadataRepository } from './infra/persistence/prisma-metadata.repository.js';
import { RedisMetadataCacheAdapter } from './infra/redis/redis-metadata-cache.adapter.js';

const MetadataEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  DEFAULT_TAKER_RATE: z.coerce.number().nonnegative().default(DEFAULT_TAKER_RATE),
  DEFAULT_WITHDRAWAL_USD: z.coerce.number().nonnegative().default(DEFAULT_WITHDRAWAL_USD),
  METADATA_SYNC_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_METADATA_SYNC_INTERVAL_MS),
  FX_SYNC_INTERVAL_MS: z.coerce.number().int().positive().default(DEFAULT_FX_SYNC_INTERVAL_MS),
});

function createConsoleLogger(): Logger {
  const write = (level: string, message: string, meta?: Record<string, unknown>): void => {
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      service: 'metadata',
      level,
      message,
      ...(meta ? { meta } : {}),
    });
    if (level === 'error') {
      console.error(entry);
    } else {
      console.log(entry);
    }
  };

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
}

async function main(): Promise<void> {
  const logHandle = attachDailyFileLogging('metadata');
  const env = loadEnv(MetadataEnvSchema);
  const logger = createConsoleLogger();
  const clock: Clock = {
    nowMs: () => Date.now(),
    nowIso: () => new Date().toISOString(),
  };

  const prisma = createPrismaClient();
  const redis = new Redis(env.REDIS_URL);
  redis.on('error', (err) => {
    console.error('[MetadataRedis] error:', err.message);
  });

  const normalizer = new NetworkNormalizerService();
  const source = new CcxtMetadataAdapter(normalizer, clock, logger);
  const repository = new PrismaMetadataRepository(prisma);
  const cache = new RedisMetadataCacheAdapter(redis);
  const fallbackProvider = new ConservativeFallbackTable(
    env.DEFAULT_TAKER_RATE,
    env.DEFAULT_WITHDRAWAL_USD,
  );
  const fxSource = new AwesomeApiFxAdapter(clock, logger);

  const syncMetadata = new SyncExchangeMetadataUseCase(
    source,
    repository,
    cache,
    fallbackProvider,
    clock,
    logger,
  );
  const syncFx = new SyncFxRateUseCase(fxSource, cache, logger);

  let metadataRunning = false;
  let fxRunning = false;

  const runMetadataCycle = async (): Promise<void> => {
    if (metadataRunning) return;
    metadataRunning = true;
    try {
      await syncMetadata.execute();
    } catch (error: unknown) {
      logger.error('Metadata sync cycle failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      metadataRunning = false;
    }
  };

  const runFxCycle = async (): Promise<void> => {
    if (fxRunning) return;
    fxRunning = true;
    try {
      await syncFx.execute();
    } catch (error: unknown) {
      logger.error('FX sync cycle failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      fxRunning = false;
    }
  };

  await Promise.all([runMetadataCycle(), runFxCycle()]);

  const metadataTimer = setInterval(() => {
    void runMetadataCycle();
  }, env.METADATA_SYNC_INTERVAL_MS);

  const fxTimer = setInterval(() => {
    void runFxCycle();
  }, env.FX_SYNC_INTERVAL_MS);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('Shutting down metadata worker', { signal });
    clearInterval(metadataTimer);
    clearInterval(fxTimer);
    await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
    logHandle.dispose();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main().catch((error: unknown) => {
  console.error('Fatal error in metadata worker', error);
  process.exit(1);
});
