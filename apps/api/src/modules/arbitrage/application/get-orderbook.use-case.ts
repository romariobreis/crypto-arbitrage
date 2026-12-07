import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type ExchangeId } from '@arb/domain';
import {
  ORDERBOOK_READER_PORT,
  type OrderBookLevel,
  type OrderBookReaderPort,
} from '../domain/ports/arbitrage-ports.js';

export interface OrderBookView {
  exchange: ExchangeId;
  pair: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  availableBuy: number;
  availableSell: number;
  fetchedAtMs: number;
}

@Injectable()
export class GetOrderBookUseCase {
  constructor(
    @Inject(ORDERBOOK_READER_PORT)
    private readonly orderBookReader: OrderBookReaderPort,
  ) {}

  async execute(exchange: ExchangeId, pair: string): Promise<OrderBookView> {
    const book = await this.orderBookReader.getOrderBook(exchange, pair);
    if (!book) {
      throw new NotFoundException(`Order book for ${pair} on ${exchange} not found in cache`);
    }

    const availableBuy = book.bids.reduce((sum, [, qty]) => sum + qty, 0);
    const availableSell = book.asks.reduce((sum, [, qty]) => sum + qty, 0);

    return {
      exchange: book.exchange,
      pair: book.pair,
      bids: book.bids,
      asks: book.asks,
      availableBuy,
      availableSell,
      fetchedAtMs: book.fetchedAtMs,
    };
  }
}
