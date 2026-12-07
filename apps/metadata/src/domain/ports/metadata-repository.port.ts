import { type ExchangeMetadataSnapshot } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type FxRateQuote } from './fx-rate-source.port.js';

/**
 * Persistent storage port for exchange coin metadata (PostgreSQL).
 */
export interface MetadataRepositoryPort {
  upsertExchangeMetadata(
    exchange: ExchangeId,
    snapshots: readonly ExchangeMetadataSnapshot[],
  ): Promise<void>;
  findByExchange(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]>;
}

/**
 * Low-latency cache port for exchange metadata and FX rates (Redis).
 */
export interface MetadataCachePort {
  setExchangeMetadata(
    exchange: ExchangeId,
    snapshots: readonly ExchangeMetadataSnapshot[],
  ): Promise<void>;
  getExchangeMetadata(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]>;
  setFxRate(quote: FxRateQuote): Promise<void>;
  getFxRate(): Promise<FxRateQuote | null>;
}
