import { type ExchangeMetadataSnapshot, type NormalizedTickEvent } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';

export interface MarketStateReaderPort {
  getTicksForPair(pair: string): Promise<NormalizedTickEvent[]>;
  getMetadata(exchange: ExchangeId, coin: string): Promise<ExchangeMetadataSnapshot | null>;
}
