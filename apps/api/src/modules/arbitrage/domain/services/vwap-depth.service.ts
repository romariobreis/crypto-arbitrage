import { type DepthBandResult, type OpportunityEvent } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type CachedOrderBook, type DepthCalculatorPort } from '../ports/arbitrage-ports.js';

const EXCHANGE_LIMITS: Record<ExchangeId, number> = {
  binance: 100,
  okx: 100,
  bybit: 100,
  gateio: 100,
  coinbase: 50,
  bitget: 100,
  kraken: 100,
  kucoin: 100,
  mexc: 50,
  cryptocom: 100,
};

const DEFAULT_BANDS_USD = [1000, 5000, 10000];

export class VwapDepthService implements DepthCalculatorPort {
  computeDepth(
    opportunity: OpportunityEvent,
    buyBook: CachedOrderBook,
    sellBook: CachedOrderBook,
  ): DepthBandResult[] {
    const buyLimit = EXCHANGE_LIMITS[opportunity.buyExchange] ?? 100;
    const sellLimit = EXCHANGE_LIMITS[opportunity.sellExchange] ?? 100;

    return DEFAULT_BANDS_USD.map((notional) => {
      const buyFill = this.fillSide(buyBook.asks, notional, buyLimit, buyBook.rawAsksCount);
      const sellFill = this.fillSide(sellBook.bids, notional, sellLimit, sellBook.rawBidsCount);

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

  private fillSide(
    levels: CachedOrderBook['asks'],
    targetNotional: number,
    publishedLimit: number,
    rawCount?: number,
  ): {
    vwap: number;
    filledNotional: number;
    insufficient: boolean;
    bookExhausted: boolean;
  } {
    let remainingUsd = targetNotional;
    let filledUsd = 0;
    let totalCoins = 0;

    for (const [price, qty] of levels) {
      if (price <= 0 || qty <= 0) continue;
      if (remainingUsd <= 0) break;

      const levelNotional = price * qty;
      if (levelNotional >= remainingUsd) {
        totalCoins += remainingUsd / price;
        filledUsd += remainingUsd;
        remainingUsd = 0;
        break;
      }

      totalCoins += qty;
      filledUsd += levelNotional;
      remainingUsd -= levelNotional;
    }

    const insufficient = remainingUsd > 1e-6;
    const effectiveCount = rawCount ?? levels.length;
    return {
      vwap: totalCoins > 0 ? filledUsd / totalCoins : 0,
      filledNotional: filledUsd,
      insufficient,
      bookExhausted: insufficient && effectiveCount >= publishedLimit,
    };
  }
}
