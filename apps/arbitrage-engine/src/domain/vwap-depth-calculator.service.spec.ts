import { describe, expect, it } from 'vitest';
import { VwapDepthCalculatorService } from './vwap-depth-calculator.service.js';

describe('VwapDepthCalculatorService', () => {
  const service = new VwapDepthCalculatorService();

  it('computes VWAP buy/sell and effective spread when liquidity is sufficient', () => {
    const result = service.calculate({
      buyExchange: 'okx',
      sellExchange: 'gateio',
      asks: [
        [10.0, 100], // $1000
        [10.2, 500], // $5100
      ],
      bids: [
        [10.5, 100], // $1050
        [10.3, 500], // $5150
      ],
      bandsUsd: [1000, 5000],
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      notional: 1000,
      vwapBuy: 10.0,
      vwapSell: 10.5,
      insufficientLiquidity: false,
      filledNotionalBuy: 1000,
      filledNotionalSell: 1000,
      bookExhaustedBuy: false,
      bookExhaustedSell: false,
    });
    expect(result[0]?.effectiveSpread).toBeCloseTo(5.0, 4);

    // For $5000:
    // Buy: 100 @ 10.0 ($1000) + 392.1568627 @ 10.2 ($4000) = 492.1568627 coins -> vwapBuy = 5000 / 492.1568627 = 10.15936255
    // Sell: 100 @ 10.5 ($1050) + 383.4951456 @ 10.3 ($3950) = 483.4951456 coins -> vwapSell = 5000 / 483.4951456 = 10.34136546
    expect(result[1]?.insufficientLiquidity).toBe(false);
    expect(result[1]?.vwapBuy).toBeCloseTo(10.1594, 3);
    expect(result[1]?.vwapSell).toBeCloseTo(10.3414, 3);
    expect(result[1]?.effectiveSpread).toBeCloseTo(1.7915, 2);
  });

  it('distinguishes true insufficientLiquidity from bookExhausted when exchange truncates levels', () => {
    const truncatedAsks = Array.from({ length: 50 }, () => [10.0, 5] as [number, number]); // 50 levels * $50 = $2500 (at Coinbase limit 50)
    const shallowBids: [number, number][] = [[10.5, 100]]; // 1 level * $1050 (< 100 limit)

    const result = service.calculate({
      buyExchange: 'coinbase',
      sellExchange: 'okx',
      asks: truncatedAsks,
      bids: shallowBids,
      bandsUsd: [10000],
      exchangeLimits: { coinbase: 50, okx: 100 },
    });

    expect(result[0]).toMatchObject({
      notional: 10000,
      insufficientLiquidity: true,
      filledNotionalBuy: 2500,
      filledNotionalSell: 1050,
      bookExhaustedBuy: true,
      bookExhaustedSell: false,
    });
  });

  it('handles empty book safely without NaN', () => {
    const result = service.calculate({
      buyExchange: 'okx',
      sellExchange: 'gateio',
      asks: [],
      bids: [],
      bandsUsd: [1000],
      exchangeLimits: { okx: 100, gateio: 100 },
    });

    expect(result[0]).toMatchObject({
      notional: 1000,
      vwapBuy: 0,
      vwapSell: 0,
      effectiveSpread: 0,
      insufficientLiquidity: true,
      filledNotionalBuy: 0,
      filledNotionalSell: 0,
    });
  });

  it('skips non-positive price/qty levels and falls back to default limit 100', () => {
    const result = service.calculate({
      buyExchange: 'binance',
      sellExchange: 'kraken',
      asks: [
        [0, 10],
        [10, -1],
        [10, 200],
      ],
      bids: [
        [10.5, 0],
        [10.5, 200],
      ],
      bandsUsd: [1000],
      exchangeLimits: {},
    });

    expect(result[0]).toMatchObject({
      vwapBuy: 10,
      vwapSell: 10.5,
      insufficientLiquidity: false,
    });
  });
});
