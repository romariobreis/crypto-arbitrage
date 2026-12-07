import {
  type DepthBandResult,
  type ExchangeHealth,
  type ExchangeMetadataSnapshot,
  type OpportunityEvent,
} from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';

export type OrderBookLevel = [price: number, qty: number];

export interface CachedOrderBook {
  exchange: ExchangeId;
  pair: string;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  rawAsksCount?: number;
  rawBidsCount?: number;
  fetchedAtMs: number;
}

export interface OpportunityUpdateMessage {
  pair: string;
  opportunities: OpportunityEvent[];
  removedIds: string[];
  updatedAtMs: number;
}

export interface OpportunityCachePort {
  listOpportunities(): Promise<OpportunityEvent[]>;
  getOpportunityById(id: string): Promise<OpportunityEvent | null>;
  getCoinMetadata(exchange: ExchangeId, coin: string): Promise<ExchangeMetadataSnapshot | null>;
}

export interface OrderBookReaderPort {
  getOrderBook(exchange: ExchangeId, pair: string): Promise<CachedOrderBook | null>;
}

export interface ExchangeHealthPort {
  listExchangeHealth(): Promise<ExchangeHealth[]>;
}

export interface FxRatePort {
  getUsdtBrlRate(): Promise<{ rate: number; source: string; updatedAtMs: number } | null>;
}

export interface OpportunityStreamHubPort {
  subscribe(
    listener: (msg: OpportunityUpdateMessage) => void,
    onReconnect?: () => void,
  ): () => void;
}

export const OPPORTUNITY_CACHE_PORT = Symbol('OPPORTUNITY_CACHE_PORT');
export const ORDERBOOK_READER_PORT = Symbol('ORDERBOOK_READER_PORT');
export const EXCHANGE_HEALTH_PORT = Symbol('EXCHANGE_HEALTH_PORT');
export const FX_RATE_PORT = Symbol('FX_RATE_PORT');
export const OPPORTUNITY_STREAM_HUB_PORT = Symbol('OPPORTUNITY_STREAM_HUB_PORT');
export const DEPTH_CALCULATOR_PORT = Symbol('DEPTH_CALCULATOR_PORT');

export interface DepthCalculatorPort {
  computeDepth(
    opportunity: OpportunityEvent,
    buyBook: CachedOrderBook,
    sellBook: CachedOrderBook,
  ): DepthBandResult[];
}
