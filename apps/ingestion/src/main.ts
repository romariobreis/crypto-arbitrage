import { z } from 'zod';
import { loadEnv } from '@arb/config';
import { EXCHANGE_IDS, type Logger } from '@arb/domain';
import {
  type ExchangeAdapterBundle,
  ExchangeIngestionOrchestrator,
} from './application/exchange-ingestion-orchestrator.js';
import { createWsConnector } from './infra/ws/index.js';
import { CcxtRestFallbackAdapter } from './infra/failover/ccxt-rest-fallback.adapter.js';
import { DirectRestFallbackAdapter } from './infra/failover/direct-rest-fallback.adapter.js';
import { DeterministicFeedAdapter } from './infra/mock/deterministic-feed.adapter.js';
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

async function bootstrap(): Promise<void> {
  const env = loadEnv(IngestionEnvSchema);
  const publisher = new RedisTickPublisherAdapter(env.REDIS_URL);
  const isMock = env.INGESTION_MODE === 'mock';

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

  const shutdown = async (signal: string): Promise<void> => {
    consoleLogger.info('Shutting down ingestion service', { signal });
    await orchestrator.stop();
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

void bootstrap();
