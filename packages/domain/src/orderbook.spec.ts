import { describe, expect, it } from 'vitest';
import { EXCHANGE_ORDERBOOK_LIMITS, fillOrderBookSide } from './orderbook.js';

describe('orderbook helpers', () => {
  it('defines limits for all 10 exchanges', () => {
    expect(EXCHANGE_ORDERBOOK_LIMITS.coinbase).toBe(50);
    expect(EXCHANGE_ORDERBOOK_LIMITS.mexc).toBe(50);
    expect(EXCHANGE_ORDERBOOK_LIMITS.binance).toBe(100);
  });

  it('computes exact single-level and multi-level VWAP while skipping invalid levels', () => {
    const res = fillOrderBookSide(
      [
        [0, 10],
        [10, -2],
        [10, 50],
        [12, 50],
      ],
      800,
      100,
    );

    // 500 USD @ 10 (50 coins) + 300 USD @ 12 (25 coins) => 800 / 75
    expect(res.insufficient).toBe(false);
    expect(res.bookExhausted).toBe(false);
    expect(res.filledNotional).toBeCloseTo(800, 6);
    expect(res.vwap).toBeCloseTo(800 / 75, 6);
  });

  it('treats remaining 1e-7 USD as sufficient and 5 USD as insufficient', () => {
    const sufficientEdge = fillOrderBookSide([[10, 100 - 1e-8]], 1000, 100);
    expect(sufficientEdge.insufficient).toBe(false);

    const insufficientEdge = fillOrderBookSide([[10, 99.5]], 1000, 100);
    expect(insufficientEdge.insufficient).toBe(true);
    expect(insufficientEdge.filledNotional).toBeCloseTo(995, 6);
    expect(insufficientEdge.bookExhausted).toBe(false);
  });

  it('marks bookExhausted when insufficient and rawCount or levels reach publishedLimit', () => {
    const exhaustedByRaw = fillOrderBookSide([[10, 10]], 1000, 50, 50);
    expect(exhaustedByRaw.insufficient).toBe(true);
    expect(exhaustedByRaw.bookExhausted).toBe(true);

    const notExhausted = fillOrderBookSide([[10, 10]], 1000, 50, 49);
    expect(notExhausted.insufficient).toBe(true);
    expect(notExhausted.bookExhausted).toBe(false);
  });

  it('returns zero vwap for empty book or zero target notional', () => {
    const empty = fillOrderBookSide([], 1000, 100);
    expect(empty.vwap).toBe(0);
    expect(empty.filledNotional).toBe(0);
    expect(empty.insufficient).toBe(true);

    const zeroTarget = fillOrderBookSide([[10, 5]], 0, 100);
    expect(zeroTarget.vwap).toBe(0);
    expect(zeroTarget.insufficient).toBe(false);
  });
});
