import { type DepthBandResult } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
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

interface SideFillResult {
  vwap: number;
  filledNotional: number;
  insufficient: boolean;
  bookExhausted: boolean;
}

export class VwapDepthCalculatorService {
  calculate(input: VwapDepthInput): DepthBandResult[] {
    const buyLimit = input.exchangeLimits[input.buyExchange] ?? 100;
    const sellLimit = input.exchangeLimits[input.sellExchange] ?? 100;

    return input.bandsUsd.map((notional) => {
      const buyFill = this.fillSide(input.asks, notional, buyLimit, input.rawAsksCount);
      const sellFill = this.fillSide(input.bids, notional, sellLimit, input.rawBidsCount);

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
    levels: OrderBookLevel[],
    targetNotional: number,
    publishedLimit: number,
    rawCount?: number,
  ): SideFillResult {
    let remainingUsd = targetNotional;
    let filledUsd = 0;
    let totalCoins = 0;

    for (const [price, qty] of levels) {
      if (price <= 0 || qty <= 0) continue;
      if (remainingUsd <= 0) break;

      const levelNotional = price * qty;
      if (levelNotional >= remainingUsd) {
        const takeCoins = remainingUsd / price;
        totalCoins += takeCoins;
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
    const bookExhausted = insufficient && effectiveCount >= publishedLimit;
    const vwap = totalCoins > 0 ? filledUsd / totalCoins : 0;

    return {
      vwap,
      filledNotional: filledUsd,
      insufficient,
      bookExhausted,
    };
  }
}
