import { describe, expect, it, vi } from 'vitest';
import { type Redis } from 'ioredis';
import { CcxtOrderBookAdapter } from './ccxt-orderbook.adapter.js';

describe('CcxtOrderBookAdapter', () => {
  it('deduplicates concurrent getOrderBook calls via singleflight per exchange:pair', async () => {
    const redis = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const fetchOrderBook = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return {
        asks: [
          [10, 5],
          [0, 1], // filtered out, but rawAsksCount preserves 2
        ],
        bids: [[9.9, 5]],
      };
    });

    const adapter = new CcxtOrderBookAdapter(redis, () => ({ fetchOrderBook }));

    const [b1, b2] = await Promise.all([
      adapter.getOrderBook('okx', 'ENS-USDT'),
      adapter.getOrderBook('okx', 'ENS-USDT'),
    ]);

    expect(fetchOrderBook).toHaveBeenCalledTimes(1);
    expect(b1).toEqual(b2);
    expect(b1?.asks).toEqual([[10, 5]]);
    expect(b1?.rawAsksCount).toBe(2);
    expect(b1?.rawBidsCount).toBe(1);
  });

  it('discards corrupted cached JSON via Zod and refetches from CCXT', async () => {
    const redis = {
      get: vi.fn().mockResolvedValue(JSON.stringify({ invalid: true })),
      set: vi.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const fetchOrderBook = vi.fn().mockResolvedValue({
      asks: [[10, 5]],
      bids: [[9.9, 5]],
    });

    const adapter = new CcxtOrderBookAdapter(redis, () => ({ fetchOrderBook }));
    const snap = await adapter.getOrderBook('okx', 'ENS-USDT');

    expect(fetchOrderBook).toHaveBeenCalledTimes(1);
    expect(snap?.asks).toEqual([[10, 5]]);
  });
});
