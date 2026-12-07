import { type Logger } from '@arb/domain';
import { type FxRateQuote, type FxRateSourcePort } from '../domain/ports/fx-rate-source.port.js';
import { type MetadataCachePort } from '../domain/ports/metadata-repository.port.js';

export const DEFAULT_FX_SYNC_INTERVAL_MS = 60_000;
export const DEFAULT_FX_TIMEOUT_MS = 10_000;

export interface SyncFxRateOptions {
  timeoutMs?: number;
}

/**
 * Use case responsible for syncing the USDT/BRL FX rate into Redis every 60s.
 */
export class SyncFxRateUseCase {
  private readonly timeoutMs: number;

  constructor(
    private readonly fxSource: FxRateSourcePort,
    private readonly cache: MetadataCachePort,
    private readonly logger: Logger,
    options: SyncFxRateOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_FX_TIMEOUT_MS;
  }

  async execute(): Promise<FxRateQuote | null> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`FX sync timeout after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
    });

    try {
      const quote = await Promise.race([
        this.fxSource.fetchUsdtBrl(controller.signal),
        timeoutPromise,
      ]);
      await this.cache.setFxRate(quote);
      this.logger.info('Synced USDT/BRL FX rate', {
        rate: quote.rate,
        source: quote.source,
      });
      return quote;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('Failed to sync USDT/BRL FX rate; keeping existing cache if any', {
        error: message,
      });
      return null;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
