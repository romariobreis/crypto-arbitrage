import { type DepthBandResult } from '@arb/contracts';
import { EXCHANGE_ORDERBOOK_LIMITS, type ExchangeId, fillOrderBookSide } from '@arb/domain';
import { type OrderBookLevel } from './ports/orderbook-provider.port.js';

export interface VwapDepthInput {
  buyExchange: ExchangeId;
  sellExchange: ExchangeId;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  rawAsksCount?: number;
  rawBidsCount?: number;
  bandsUsd: number[];
  exchangeLimits: Partial<Record<ExchangeId, number>>;
}

export class VwapDepthCalculatorService {
  calculate(input: VwapDepthInput): DepthBandResult[] {
    const buyLimit =
      input.exchangeLimits[input.buyExchange] ??
      EXCHANGE_ORDERBOOK_LIMITS[input.buyExchange] ??
      100;
    const sellLimit =
      input.exchangeLimits[input.sellExchange] ??
      EXCHANGE_ORDERBOOK_LIMITS[input.sellExchange] ??
      100;

    return input.bandsUsd.map((notional) => {
      const buyFill = fillOrderBookSide(input.asks, notional, buyLimit, input.rawAsksCount);
      const sellFill = fillOrderBookSide(input.bids, notional, sellLimit, input.rawBidsCount);

      const effectiveSpread =
        buyFill.vwap > 0 && sellFill.vwap > 0
          ? ((sellFill.vwap - buyFill.vwap) / buyFill.vwap) * 100
          : 0;

      return {
        notional,
        vwapBuy: buyFill.vwap,
        vwapSell: sellFill.vwap,
        effectiveSpread,
        insufficientLiquidity: buyFill.insufficient || sellFill.insufficient,
        filledNotionalBuy: buyFill.filledNotional,
        filledNotionalSell: sellFill.filledNotional,
        bookExhaustedBuy: buyFill.bookExhausted,
        bookExhaustedSell: sellFill.bookExhausted,
      };
    });
  }
}
