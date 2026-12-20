import { type ExchangeMetadataSnapshot } from '@arb/contracts';
import { type Clock, EXCHANGE_IDS, type ExchangeId, type Logger } from '@arb/domain';
import {
  type ConservativeFallbackProviderPort,
  type ExchangeMetadataSourcePort,
} from '../domain/ports/exchange-metadata-source.port.js';
import {
  type MetadataCachePort,
  type MetadataRepositoryPort,
} from '../domain/ports/metadata-repository.port.js';

export const DEFAULT_METADATA_SYNC_INTERVAL_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_CONCURRENCY = 2;
export const DEFAULT_EXCHANGE_TIMEOUT_MS = 30_000;
export const DEFAULT_SNAPSHOT_PRESERVATION_MS = 60 * 60 * 1000;

const MAX_ERROR_MESSAGE_LENGTH = 200;

function extractErrorDetail(err: unknown, depth = 0): string {
  if (depth > 3 || err === null || err === undefined) {
    return '';
  }
  if (!(err instanceof Error)) {
    return String(err).trim();
  }
  const message = err.message.trim();
  const code =
    'code' in err && (typeof err.code === 'string' || typeof err.code === 'number')
      ? String(err.code).trim()
      : '';
  const aggregateParts =
    err instanceof AggregateError
      ? err.errors.map((inner) => extractErrorDetail(inner, depth + 1)).filter(Boolean)
      : [];
  const causeDetail = 'cause' in err ? extractErrorDetail(err.cause, depth + 1) : '';

  const parts: string[] = [];
  if (message) {
    parts.push(message);
  }
  if (aggregateParts.length > 0) {
    parts.push(aggregateParts.join('; '));
  }
  if (causeDetail && causeDetail !== message) {
    parts.push(causeDetail);
  }
  if (parts.length === 0 && code) {
    parts.push(code);
  }
  return parts.join(' ');
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = extractErrorDetail(err);
  const cleaned = raw
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`
    : cleaned;
}

export interface SyncExchangeMetadataOptions {
  exchanges?: readonly ExchangeId[];
  maxConcurrency?: number;
  exchangeTimeoutMs?: number;
  snapshotPreservationMs?: number;
}

export type ExchangeSyncOutcome = 'live' | 'preserved' | 'fallback';

export interface ExchangeSyncResult {
  exchange: ExchangeId;
  outcome: ExchangeSyncOutcome;
  coinCount: number;
  error?: string;
}

export interface SyncExchangeMetadataSummary {
  results: ExchangeSyncResult[];
  liveCount: number;
  preservedCount: number;
  fallbackCount: number;
}

/**
 * Runs an async worker function over items with bounded concurrency.
 */
async function mapWithConcurrency<TItem, TResult>(
  items: readonly TItem[],
  concurrency: number,
  worker: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<TResult>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex];
      if (item !== undefined) {
        results[currentIndex] = await worker(item);
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

function getLatestValidUpdatedAtMs(snapshots: readonly ExchangeMetadataSnapshot[]): number | null {
  let latest: number | null = null;
  for (const snapshot of snapshots) {
    if (!snapshot.estimated && (latest === null || snapshot.updatedAtMs > latest)) {
      latest = snapshot.updatedAtMs;
    }
  }
  return latest;
}

/**
 * Use case responsible for syncing exchange coin/network metadata with bounded concurrency,
 * per-exchange timeouts, 60-minute snapshot preservation, and conservative fallback.
 */
export class SyncExchangeMetadataUseCase {
  private readonly exchanges: readonly ExchangeId[];
  private readonly maxConcurrency: number;
  private readonly exchangeTimeoutMs: number;
  private readonly snapshotPreservationMs: number;

  constructor(
    private readonly source: ExchangeMetadataSourcePort,
    private readonly repository: MetadataRepositoryPort,
    private readonly cache: MetadataCachePort,
    private readonly fallbackProvider: ConservativeFallbackProviderPort,
    private readonly clock: Clock,
    private readonly logger: Logger,
    options: SyncExchangeMetadataOptions = {},
  ) {
    this.exchanges = options.exchanges ?? EXCHANGE_IDS;
    this.maxConcurrency = options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
    this.exchangeTimeoutMs = options.exchangeTimeoutMs ?? DEFAULT_EXCHANGE_TIMEOUT_MS;
    this.snapshotPreservationMs =
      options.snapshotPreservationMs ?? DEFAULT_SNAPSHOT_PRESERVATION_MS;
  }

  async execute(): Promise<SyncExchangeMetadataSummary> {
    const results = await mapWithConcurrency(this.exchanges, this.maxConcurrency, (exchange) =>
      this.syncSingleExchange(exchange),
    );

    let liveCount = 0;
    let preservedCount = 0;
    let fallbackCount = 0;

    for (const result of results) {
      if (result.outcome === 'live') liveCount += 1;
      else if (result.outcome === 'preserved') preservedCount += 1;
      else fallbackCount += 1;
    }

    return { results, liveCount, preservedCount, fallbackCount };
  }

  private async syncSingleExchange(exchange: ExchangeId): Promise<ExchangeSyncResult> {
    try {
      const snapshots = await this.fetchWithTimeout(exchange);
      if (snapshots.length === 0) {
        throw new Error(`No metadata snapshots returned for ${exchange}`);
      }

      await this.persistAndCache(exchange, snapshots);
      this.logger.info('Synced live exchange metadata', {
        exchange,
        coinCount: snapshots.length,
      });
      return { exchange, outcome: 'live', coinCount: snapshots.length };
    } catch (error: unknown) {
      const message = sanitizeErrorMessage(error);
      try {
        return await this.handleExchangeFailure(exchange, message);
      } catch (fallbackError: unknown) {
        this.logger.warn('Failed to handle exchange metadata failure', {
          exchange,
          reason: sanitizeErrorMessage(fallbackError),
        });
        return {
          exchange,
          outcome: 'fallback',
          coinCount: 0,
          error: message,
        };
      }
    }
  }

  private async fetchWithTimeout(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Timeout after ${this.exchangeTimeoutMs}ms fetching ${exchange}`));
      }, this.exchangeTimeoutMs);
    });

    try {
      return await Promise.race([
        this.source.fetchExchangeMetadata(exchange, controller.signal),
        timeoutPromise,
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private async handleExchangeFailure(
    exchange: ExchangeId,
    errorMessage: string,
  ): Promise<ExchangeSyncResult> {
    const nowMs = this.clock.nowMs();
    const cached = await this.safeLoadCached(exchange);
    const previous = cached.length > 0 ? cached : await this.safeLoadPersisted(exchange);

    const latestValidAt = getLatestValidUpdatedAtMs(previous);
    if (latestValidAt !== null && nowMs - latestValidAt <= this.snapshotPreservationMs) {
      if (cached.length === 0 && previous.length > 0) {
        try {
          await this.cache.setExchangeMetadata(exchange, previous);
        } catch (error: unknown) {
          this.logger.error('Failed to rehydrate preserved metadata in Redis cache', {
            exchange,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      this.logger.warn('Preserving previous valid exchange metadata snapshot', {
        exchange,
        ageMs: nowMs - latestValidAt,
        coinCount: previous.length,
        reason: errorMessage,
      });
      return {
        exchange,
        outcome: 'preserved',
        coinCount: previous.length,
        error: errorMessage,
      };
    }

    const fallbackSnapshots = this.fallbackProvider.buildFallbackSnapshots(
      exchange,
      nowMs,
      previous,
    );
    await this.persistAndCache(exchange, fallbackSnapshots);
    this.logger.warn('Applied conservative fallback metadata', {
      exchange,
      coinCount: fallbackSnapshots.length,
      reason: errorMessage,
    });
    return {
      exchange,
      outcome: 'fallback',
      coinCount: fallbackSnapshots.length,
      error: errorMessage,
    };
  }

  private async persistAndCache(
    exchange: ExchangeId,
    snapshots: readonly ExchangeMetadataSnapshot[],
  ): Promise<void> {
    try {
      await this.repository.upsertExchangeMetadata(exchange, snapshots);
    } catch (error: unknown) {
      this.logger.error('Failed to persist exchange metadata in Postgres', {
        exchange,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      await this.cache.setExchangeMetadata(exchange, snapshots);
    } catch (error: unknown) {
      this.logger.error('Failed to cache exchange metadata in Redis', {
        exchange,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async safeLoadCached(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]> {
    try {
      return await this.cache.getExchangeMetadata(exchange);
    } catch {
      return [];
    }
  }

  private async safeLoadPersisted(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]> {
    try {
      return await this.repository.findByExchange(exchange);
    } catch {
      return [];
    }
  }
}
