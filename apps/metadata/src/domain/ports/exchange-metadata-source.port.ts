import { type ExchangeMetadataSnapshot } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';

/**
 * Port for fetching raw/normalized coin & network metadata from an exchange source.
 */
export interface ExchangeMetadataSourcePort {
  fetchExchangeMetadata(
    exchange: ExchangeId,
    signal?: AbortSignal,
  ): Promise<ExchangeMetadataSnapshot[]>;
}

/**
 * Port for generating conservative fallback snapshots when live metadata is unavailable.
 */
export interface ConservativeFallbackProviderPort {
  buildFallbackSnapshots(
    exchange: ExchangeId,
    updatedAtMs: number,
    previousSnapshots?: readonly ExchangeMetadataSnapshot[],
  ): ExchangeMetadataSnapshot[];
}
