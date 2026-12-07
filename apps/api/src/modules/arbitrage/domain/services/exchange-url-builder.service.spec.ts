import { describe, expect, it } from 'vitest';
import { EXCHANGE_IDS } from '@arb/domain';
import { ExchangeUrlBuilderService } from './exchange-url-builder.service.js';

describe('ExchangeUrlBuilderService', () => {
  const builder = new ExchangeUrlBuilderService();

  it('builds valid direct spot trade URLs for all 10 exchanges', () => {
    for (const exchange of EXCHANGE_IDS) {
      const url = builder.buildSpotTradeUrl(exchange, 'ENS-USDT');
      expect(url.startsWith('https://')).toBe(true);
      expect(url.toUpperCase()).toContain('ENS');
      expect(url.toUpperCase()).toContain('USDT');
    }
  });

  it('throws on invalid pair format', () => {
    expect(() => builder.buildSpotTradeUrl('binance', 'invalid')).toThrow();
  });
});
