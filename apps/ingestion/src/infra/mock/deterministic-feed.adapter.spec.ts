import { EXCHANGE_IDS } from '@arb/domain';
import { describe, expect, it } from 'vitest';
import { computeMockBidAsk, DEFAULT_MOCK_PAIRS } from './deterministic-feed.adapter.js';

const STEPS = [0, 1, 2, 3, 4, 5, 10];

describe('DeterministicFeedAdapter pricing invariants', () => {
  it('ensures bid < ask for every exchange, pair, and step', () => {
    for (const step of STEPS) {
      for (const seed of DEFAULT_MOCK_PAIRS) {
        for (let i = 0; i < EXCHANGE_IDS.length; i += 1) {
          const { bid, ask } = computeMockBidAsk(seed.basePrice, i, seed.pair, step);
          expect(bid).toBeLessThan(ask);
        }
      }
    }
  });

  it('keeps ENS-USDT gross spread > 3.2% with binance -> okx strictly top across steps', () => {
    const ens = DEFAULT_MOCK_PAIRS.find((p) => p.pair === 'ENS-USDT')!;
    const binanceIdx = EXCHANGE_IDS.indexOf('binance');
    const okxIdx = EXCHANGE_IDS.indexOf('okx');

    for (const step of STEPS) {
      const quotes = EXCHANGE_IDS.map((exchange, idx) => ({
        exchange,
        ...computeMockBidAsk(ens.basePrice, idx, ens.pair, step),
      }));

      const lowestAsk = Math.min(...quotes.map((q) => q.ask));
      const highestBid = Math.max(...quotes.map((q) => q.bid));
      const grossSpreadPct = ((highestBid - lowestAsk) / lowestAsk) * 100;

      expect(grossSpreadPct).toBeGreaterThan(3.2);
      expect(quotes[binanceIdx]!.ask).toBe(lowestAsk);
      expect(quotes[okxIdx]!.bid).toBe(highestBid);

      const otherBids = quotes.filter((_, idx) => idx !== okxIdx).map((q) => q.bid);
      expect(quotes[okxIdx]!.bid).toBeGreaterThan(Math.max(...otherBids));
    }
  });

  it('keeps BTC-USDT, ETH-USDT, and SOL-USDT max gross spread < 1.8% across steps', () => {
    const moderatePairs = DEFAULT_MOCK_PAIRS.filter((p) =>
      ['BTC-USDT', 'ETH-USDT', 'SOL-USDT'].includes(p.pair),
    );

    for (const step of STEPS) {
      for (const seed of moderatePairs) {
        const quotes = EXCHANGE_IDS.map((_, idx) =>
          computeMockBidAsk(seed.basePrice, idx, seed.pair, step),
        );
        const lowestAsk = Math.min(...quotes.map((q) => q.ask));
        const highestBid = Math.max(...quotes.map((q) => q.bid));
        const grossSpreadPct = ((highestBid - lowestAsk) / lowestAsk) * 100;

        expect(grossSpreadPct).toBeLessThan(1.8);
      }
    }
  });

  it('keeps XRP-USDT lowest ask on binance across steps', () => {
    const xrp = DEFAULT_MOCK_PAIRS.find((p) => p.pair === 'XRP-USDT')!;
    const binanceIdx = EXCHANGE_IDS.indexOf('binance');

    for (const step of STEPS) {
      const quotes = EXCHANGE_IDS.map((_, idx) =>
        computeMockBidAsk(xrp.basePrice, idx, xrp.pair, step),
      );
      const lowestAsk = Math.min(...quotes.map((q) => q.ask));
      expect(quotes[binanceIdx]!.ask).toBe(lowestAsk);
    }
  });
});
