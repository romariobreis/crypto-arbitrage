import { type ExchangeId } from '@arb/domain';

export type OrderBookLevel = [price: number, qty: number];

export interface OrderBookSnapshot {
  exchange: ExchangeId;
  pair: string;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  fetchedAtMs: number;
}

export interface OrderBookProviderPort {
  getOrderBook(exchange: ExchangeId, pair: string): Promise<OrderBookSnapshot | null>;
}
