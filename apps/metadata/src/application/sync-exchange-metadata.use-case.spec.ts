import { describe, expect, it, vi } from 'vitest';
import { type ExchangeMetadataSnapshot } from '@arb/contracts';
import { type Clock, EXCHANGE_IDS, type ExchangeId, type Logger } from '@arb/domain';
import {
  type ConservativeFallbackProviderPort,
  type ExchangeMetadataSourcePort,
} from '../domain/ports/exchange-metadata-source.port.js';
import { type FxRateQuote } from '../domain/ports/fx-rate-source.port.js';
import {
  type MetadataCachePort,
  type MetadataRepositoryPort,
} from '../domain/ports/metadata-repository.port.js';
import { ConservativeFallbackTable } from '../infra/ccxt/conservative-fallback.table.js';
import { SyncExchangeMetadataUseCase } from './sync-exchange-metadata.use-case.js';

function createNoopLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createFakeClock(initialMs: number): { clock: Clock; setNow: (ms: number) => void } {
  let now = initialMs;
  return {
    clock: {
      nowMs: () => now,
      nowIso: () => new Date(now).toISOString(),
    },
    setNow: (ms: number) => {
      now = ms;
    },
  };
}

function makeSnapshot(
  exchange: ExchangeId,
  coin: string,
  updatedAtMs: number,
  estimated = false,
): ExchangeMetadataSnapshot {
  return {
    exchange,
    coin,
    takerFeeRate: 0.001,
    estimated,
    networks: [
      {
        network: 'TRC20',
        rawNetwork: 'TRX',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 1.0,
        minWithdraw: 10.0,
        confirmations: 20,
      },
    ],
    updatedAtMs,
  };
}

function createInMemoryStores(): {
  repository: MetadataRepositoryPort;
  cache: MetadataCachePort;
} {
  const db = new Map<ExchangeId, ExchangeMetadataSnapshot[]>();
  const redis = new Map<ExchangeId, ExchangeMetadataSnapshot[]>();
  let fxRate: FxRateQuote | null = null;

  return {
    repository: {
      upsertExchangeMetadata: vi.fn(async (exchange, snapshots) => {
        db.set(exchange, [...snapshots]);
      }),
      findByExchange: vi.fn(async (exchange) => db.get(exchange) ?? []),
    },
    cache: {
      setExchangeMetadata: vi.fn(async (exchange, snapshots) => {
        redis.set(exchange, [...snapshots]);
      }),
      getExchangeMetadata: vi.fn(async (exchange) => redis.get(exchange) ?? []),
      setFxRate: vi.fn(async (quote) => {
        fxRate = quote;
      }),
      getFxRate: vi.fn(async () => fxRate),
    },
  };
}

describe('SyncExchangeMetadataUseCase', () => {
  it('syncs all 10 exchanges with max concurrency <= 4', async () => {
    const { clock } = createFakeClock(1_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback: ConservativeFallbackProviderPort = new ConservativeFallbackTable();

    let active = 0;
    let peakConcurrency = 0;

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        active += 1;
        peakConcurrency = Math.max(peakConcurrency, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return [makeSnapshot(exchange, 'USDT', clock.nowMs())];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      { maxConcurrency: 4 },
    );

    const summary = await useCase.execute();

    expect(summary.liveCount).toBe(EXCHANGE_IDS.length);
    expect(summary.preservedCount).toBe(0);
    expect(summary.fallbackCount).toBe(0);
    expect(peakConcurrency).toBeLessThanOrEqual(4);
    expect(peakConcurrency).toBeGreaterThan(1);
  });

  it('preserves valid snapshot up to 60 minutes on failure, then falls back with estimated: true', async () => {
    const baseMs = 10_000_000;
    const { clock, setNow } = createFakeClock(baseMs);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();

    let shouldFail = false;
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        if (shouldFail && exchange === 'binance') {
          throw new Error('Binance rate limit');
        }
        return [makeSnapshot(exchange, 'USDT', clock.nowMs(), false)];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      {
        exchanges: ['binance', 'okx'],
        snapshotPreservationMs: 60 * 60 * 1000,
      },
    );

    // 1. Initial live sync
    const first = await useCase.execute();
    expect(first.liveCount).toBe(2);

    // 2. Fail at +30m -> preserved (estimated remains false)
    shouldFail = true;
    setNow(baseMs + 30 * 60 * 1000);
    const second = await useCase.execute();
    expect(second.liveCount).toBe(1);
    expect(second.preservedCount).toBe(1);
    expect(second.fallbackCount).toBe(0);

    const binanceCachedPreserved = await cache.getExchangeMetadata('binance');
    expect(binanceCachedPreserved[0]?.estimated).toBe(false);

    // 3. Fail at +61m -> expired, conservative fallback applied (estimated: true)
    setNow(baseMs + 61 * 60 * 1000);
    const third = await useCase.execute();
    expect(third.liveCount).toBe(1);
    expect(third.preservedCount).toBe(0);
    expect(third.fallbackCount).toBe(1);

    const binanceFallback = await cache.getExchangeMetadata('binance');
    expect(binanceFallback[0]?.estimated).toBe(true);
  });

  it('applies timeout per exchange without aborting other exchanges', async () => {
    const { clock } = createFakeClock(5_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange, signal) => {
        if (exchange === 'kraken') {
          await new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        return [makeSnapshot(exchange, 'BTC', clock.nowMs())];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      {
        exchanges: ['kraken', 'bybit'],
        exchangeTimeoutMs: 30,
      },
    );

    const summary = await useCase.execute();
    expect(summary.liveCount).toBe(1);
    expect(summary.fallbackCount).toBe(1);

    const krakenFallback = await cache.getExchangeMetadata('kraken');
    expect(krakenFallback.length).toBeGreaterThan(0);
    expect(krakenFallback.every((s) => s.estimated)).toBe(true);
  });

  it('restores preserved snapshot from Postgres when Redis cache is empty', async () => {
    const baseMs = 20_000_000;
    const { clock, setNow } = createFakeClock(baseMs);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();

    await repository.upsertExchangeMetadata('gateio', [
      makeSnapshot('gateio', 'ETH', baseMs, false),
    ]);

    setNow(baseMs + 10 * 60 * 1000);
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async () => []),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      { exchanges: ['gateio'] },
    );

    const summary = await useCase.execute();
    expect(summary.preservedCount).toBe(1);
    const rehydrated = await cache.getExchangeMetadata('gateio');
    expect(rehydrated[0]?.coin).toBe('ETH');
    expect(rehydrated[0]?.estimated).toBe(false);
  });

  it('isolates persistence and cache failures so one exchange does not abort others', async () => {
    const { clock } = createFakeClock(30_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();

    const originalUpsert = repository.upsertExchangeMetadata;
    repository.upsertExchangeMetadata = vi.fn(async (exchange, snapshots) => {
      if (exchange === 'binance') {
        throw new Error('Postgres connection reset');
      }
      await originalUpsert(exchange, snapshots);
    });

    const originalCacheSet = cache.setExchangeMetadata;
    cache.setExchangeMetadata = vi.fn(async (exchange, snapshots) => {
      if (exchange === 'okx') {
        throw new Error('Redis OOM');
      }
      await originalCacheSet(exchange, snapshots);
    });

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => [
        makeSnapshot(exchange, 'USDT', clock.nowMs()),
      ]),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      { exchanges: ['binance', 'okx', 'bybit'] },
    );

    const summary = await useCase.execute();
    expect(summary.liveCount).toBe(3);
    expect(summary.fallbackCount).toBe(0);

    const bybitCached = await cache.getExchangeMetadata('bybit');
    expect(bybitCached).toHaveLength(1);
    const binanceCached = await cache.getExchangeMetadata('binance');
    expect(binanceCached).toHaveLength(1);
  });

  it('continues preserving Postgres snapshot even if Redis rehydration throws', async () => {
    const baseMs = 40_000_000;
    const { clock, setNow } = createFakeClock(baseMs);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();

    await repository.upsertExchangeMetadata('gateio', [
      makeSnapshot('gateio', 'ETH', baseMs, false),
    ]);

    cache.setExchangeMetadata = vi.fn(async () => {
      throw 'redis unavailable';
    });

    setNow(baseMs + 10 * 60 * 1000);
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async () => []),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      { exchanges: ['gateio'] },
    );

    const summary = await useCase.execute();
    expect(summary.preservedCount).toBe(1);
  });

  it('sanitizes URLs and truncates error messages longer than 200 chars', async () => {
    const { clock } = createFakeClock(50_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();
    const logger = createNoopLogger();

    const longDetail = 'x'.repeat(240);
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async () => {
        throw new Error(
          `Request failed at https://api.binance.com/sapi/v1/capital/config/getall?signature=secret   ${longDetail}`,
        );
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      logger,
      { exchanges: ['binance'] },
    );

    const summary = await useCase.execute();
    const result = summary.results[0];

    expect(result?.outcome).toBe('fallback');
    expect(result?.error).toContain('[url]');
    expect(result?.error).not.toContain('https://');
    expect(result?.error).not.toContain('signature=secret');
    expect(result?.error?.length).toBeLessThanOrEqual(200);
    expect(result?.error?.endsWith('...')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      'Applied conservative fallback metadata',
      expect.objectContaining({
        exchange: 'binance',
        reason: result?.error,
      }),
    );
  });

  it('uses default maxConcurrency === 2 when not specified using deterministic barriers', async () => {
    const { clock } = createFakeClock(1_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback: ConservativeFallbackProviderPort = new ConservativeFallbackTable();

    function createDeferred(): { promise: Promise<void>; resolve: () => void } {
      let resolve!: () => void;
      const promise = new Promise<void>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    }

    const batch1 = [createDeferred(), createDeferred()];
    const batch2 = [createDeferred(), createDeferred()];
    let calls = 0;
    let active = 0;
    let peakConcurrency = 0;

    let resolveBatch1Ready!: () => void;
    const batch1Ready = new Promise<void>((resolve) => {
      resolveBatch1Ready = resolve;
    });
    let resolveBatch2Ready!: () => void;
    const batch2Ready = new Promise<void>((resolve) => {
      resolveBatch2Ready = resolve;
    });

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        const index = calls;
        calls += 1;
        active += 1;
        peakConcurrency = Math.max(peakConcurrency, active);
        if (calls === 2) {
          resolveBatch1Ready();
        } else if (calls === 4) {
          resolveBatch2Ready();
        }
        const gate = index < 2 ? batch1[index] : batch2[index - 2];
        await gate?.promise;
        active -= 1;
        return [makeSnapshot(exchange, 'USDT', clock.nowMs())];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      createNoopLogger(),
      { exchanges: ['binance', 'okx', 'bybit', 'gateio'] },
    );

    const execPromise = useCase.execute();
    await batch1Ready;

    expect(active).toBe(2);
    expect(peakConcurrency).toBe(2);
    expect(calls).toBe(2);

    batch1.forEach((d) => d.resolve());
    await batch2Ready;

    expect(active).toBe(2);
    expect(peakConcurrency).toBe(2);
    expect(calls).toBe(4);

    batch2.forEach((d) => d.resolve());
    const summary = await execPromise;

    expect(summary.liveCount).toBe(4);
    expect(peakConcurrency).toBe(2);
  });

  it('includes Error.cause details while redacting URLs in sanitizeErrorMessage', async () => {
    const { clock } = createFakeClock(50_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();
    const logger = createNoopLogger();

    const cause = Object.assign(new Error('connect ETIMEDOUT https://api.okx.com/internal'), {
      code: 'ETIMEDOUT',
    });
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async () => {
        throw new Error('okx GET https://api.okx.com/foo fetch failed:', { cause });
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      logger,
      { exchanges: ['okx'] },
    );

    const summary = await useCase.execute();
    const result = summary.results[0];

    expect(result?.error).toContain('[url]');
    expect(result?.error).toContain('connect ETIMEDOUT');
    expect(result?.error).not.toContain('https://');
  });

  it('catches errors thrown inside handleExchangeFailure without crashing execute', async () => {
    const { clock } = createFakeClock(60_000_000);
    const { repository, cache } = createInMemoryStores();
    const logger = createNoopLogger();

    const fallback: ConservativeFallbackProviderPort = {
      buildFallbackSnapshots: vi.fn(() => {
        throw new Error('fallback boom https://internal.example/path');
      }),
    };

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        if (exchange === 'binance') {
          throw new Error('upstream down');
        }
        return [makeSnapshot(exchange, 'USDT', clock.nowMs())];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      logger,
      { exchanges: ['binance', 'okx'] },
    );

    const summary = await useCase.execute();

    expect(summary.liveCount).toBe(1);
    expect(summary.fallbackCount).toBe(1);
    const binanceResult = summary.results.find((r) => r.exchange === 'binance');
    expect(binanceResult).toEqual({
      exchange: 'binance',
      outcome: 'fallback',
      coinCount: 0,
      error: 'upstream down',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to handle exchange metadata failure',
      expect.objectContaining({
        exchange: 'binance',
        reason: 'fallback boom [url]',
      }),
    );
  });

  it('sanitizes AggregateError with >5 errors and code-only error fallback via @arb/config', async () => {
    const { clock } = createFakeClock(70_000_000);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();
    const logger = createNoopLogger();

    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        if (exchange === 'binance') {
          throw new AggregateError(
            [
              new Error('err1 https://api.binance.com/a'),
              new Error('err2'),
              new Error('err3'),
              new Error('err4'),
              new Error('err5'),
              new Error('err6'),
              new Error('err7'),
            ],
            'batch failed',
          );
        }
        throw Object.assign(new Error(''), { code: 'ECONNRESET' });
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      logger,
      { exchanges: ['binance', 'okx'] },
    );

    const summary = await useCase.execute();
    const binance = summary.results.find((r) => r.exchange === 'binance');
    const okx = summary.results.find((r) => r.exchange === 'okx');

    expect(binance?.error).toContain('batch failed');
    expect(binance?.error).toContain('[url]');
    expect(binance?.error).not.toContain('https://');
    expect(binance?.error).toContain('(+2 more)');
    expect(okx?.error).toBe('[ECONNRESET]');
  });

  it('redacts URLs and secrets in Redis rehydration, Postgres persist, and Redis cache set catch paths', async () => {
    const baseMs = 80_000_000;
    const { clock, setNow } = createFakeClock(baseMs);
    const { repository, cache } = createInMemoryStores();
    const fallback = new ConservativeFallbackTable();
    const logger = createNoopLogger();

    const assertSanitized = (raw: unknown) => {
      const msg = String(raw);
      expect(msg).toContain('[url]');
      expect(msg).toContain('[REDACTED]');
      expect(msg).not.toContain('https://');
      expect(msg).not.toContain('secret-api-key');
      expect(msg).not.toContain('secret-bearer-token');
    };

    const makeSecretError = (label: string) =>
      new Error(
        `${label} https://internal.example/db?apiKey=secret-api-key Authorization: Bearer secret-bearer-token`,
      );

    // Seed Postgres for gateio so Redis rehydration runs when fetch fails
    await repository.upsertExchangeMetadata('gateio', [
      makeSnapshot('gateio', 'ETH', baseMs, false),
    ]);

    const originalUpsert = repository.upsertExchangeMetadata;
    repository.upsertExchangeMetadata = vi.fn(async (exchange, snapshots) => {
      if (exchange === 'binance') {
        throw makeSecretError('postgres persist');
      }
      await originalUpsert(exchange, snapshots);
    });

    const originalCacheSet = cache.setExchangeMetadata;
    cache.setExchangeMetadata = vi.fn(async (exchange, snapshots) => {
      if (exchange === 'gateio') {
        throw makeSecretError('redis rehydrate');
      }
      if (exchange === 'okx') {
        throw makeSecretError('redis cache set');
      }
      await originalCacheSet(exchange, snapshots);
    });

    setNow(baseMs + 10 * 60 * 1000);
    const source: ExchangeMetadataSourcePort = {
      fetchExchangeMetadata: vi.fn(async (exchange) => {
        if (exchange === 'gateio') {
          return [];
        }
        return [makeSnapshot(exchange, 'USDT', clock.nowMs())];
      }),
    };

    const useCase = new SyncExchangeMetadataUseCase(
      source,
      repository,
      cache,
      fallback,
      clock,
      logger,
      { exchanges: ['gateio', 'binance', 'okx'] },
    );

    const summary = await useCase.execute();
    expect(summary.preservedCount).toBe(1);
    expect(summary.liveCount).toBe(2);

    const errorCalls = (logger.error as ReturnType<typeof vi.fn>).mock.calls;

    const rehydrateCall = errorCalls.find(
      (c) => c[0] === 'Failed to rehydrate preserved metadata in Redis cache',
    );
    expect(rehydrateCall).toBeDefined();
    expect(rehydrateCall?.[1]?.exchange).toBe('gateio');
    assertSanitized(rehydrateCall?.[1]?.error);

    const persistCall = errorCalls.find(
      (c) => c[0] === 'Failed to persist exchange metadata in Postgres',
    );
    expect(persistCall).toBeDefined();
    expect(persistCall?.[1]?.exchange).toBe('binance');
    assertSanitized(persistCall?.[1]?.error);

    const cacheSetCall = errorCalls.find(
      (c) => c[0] === 'Failed to cache exchange metadata in Redis',
    );
    expect(cacheSetCall).toBeDefined();
    expect(cacheSetCall?.[1]?.exchange).toBe('okx');
    assertSanitized(cacheSetCall?.[1]?.error);
  });
});
