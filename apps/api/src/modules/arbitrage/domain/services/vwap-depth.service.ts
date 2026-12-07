import { type DepthBandResult, type OpportunityEvent } from '@arb/contracts';
import { EXCHANGE_ORDERBOOK_LIMITS, fillOrderBookSide } from '@arb/domain';
import { type CachedOrderBook, type DepthCalculatorPort } from '../ports/arbitrage-ports.js';

const DEFAULT_BANDS_USD = [1000, 5000, 10000];

export class VwapDepthService implements DepthCalculatorPort {
  computeDepth(
    opportunity: OpportunityEvent,
    buyBook: CachedOrderBook,
    sellBook: CachedOrderBook,
  ): DepthBandResult[] {
    const buyLimit = EXCHANGE_ORDERBOOK_LIMITS[opportunity.buyExchange] ?? 100;
    const sellLimit = EXCHANGE_ORDERBOOK_LIMITS[opportunity.sellExchange] ?? 100;

    return DEFAULT_BANDS_USD.map((notional) => {
      const buyFill = fillOrderBookSide(buyBook.asks, notional, buyLimit, buyBook.rawAsksCount);
      const sellFill = fillOrderBookSide(sellBook.bids, notional, sellLimit, sellBook.rawBidsCount);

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
