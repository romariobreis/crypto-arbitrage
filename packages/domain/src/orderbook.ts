import { type ExchangeId } from './exchanges.js';

export type OrderBookLevel = [price: number, qty: number];

export const EXCHANGE_ORDERBOOK_LIMITS: Record<ExchangeId, number> = {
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

export interface SideFillResult {
  vwap: number;
  filledNotional: number;
  insufficient: boolean;
  bookExhausted: boolean;
}

export function fillOrderBookSide(
  levels: readonly OrderBookLevel[],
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
