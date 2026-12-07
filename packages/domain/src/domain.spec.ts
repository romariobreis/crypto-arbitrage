import { describe, expect, it } from 'vitest';
import {
  EXCHANGE_IDS,
  formatNormalizedPair,
  isExchangeId,
  parseNormalizedPair,
} from './index.js';

describe('@arb/domain', () => {
  describe('EXCHANGE_IDS', () => {
    it('contains the exact 10 canonical exchanges', () => {
      expect(EXCHANGE_IDS).toEqual([
        'binance',
        'okx',
        'bybit',
        'gateio',
        'coinbase',
        'bitget',
        'kraken',
        'kucoin',
        'mexc',
        'cryptocom',
      ]);
      expect(EXCHANGE_IDS).toHaveLength(10);
    });

    it('validates exchange IDs via isExchangeId', () => {
      expect(isExchangeId('binance')).toBe(true);
      expect(isExchangeId('cryptocom')).toBe(true);
      expect(isExchangeId('htx')).toBe(false);
      expect(isExchangeId('')).toBe(false);
    });
  });

  describe('NormalizedPair', () => {
    it('parses a valid BASE-QUOTE pair', () => {
      expect(parseNormalizedPair('BTC-USDT')).toEqual({
        base: 'BTC',
        quote: 'USDT',
        value: 'BTC-USDT',
      });
    });

    it('formats base and quote into uppercase BASE-QUOTE', () => {
      expect(formatNormalizedPair('btc', 'usdt')).toBe('BTC-USDT');
      expect(formatNormalizedPair(' eth ', ' usdc ')).toBe('ETH-USDC');
    });

    it('throws on malformed pairs', () => {
      expect(() => parseNormalizedPair('BTCUSDT')).toThrow(/Invalid normalized pair/i);
      expect(() => parseNormalizedPair('btc-usdt')).toThrow(/Invalid normalized pair/i);
      expect(() => parseNormalizedPair('BTC-')).toThrow(/Invalid normalized pair/i);
      expect(() => formatNormalizedPair('', 'USDT')).toThrow(/Invalid normalized pair/i);
    });
  });
});
