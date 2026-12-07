import { describe, expect, it } from 'vitest';
import { type ExchangeId } from '@arb/domain';
import { ExchangeUrlBuilderService } from './exchange-url-builder.service.js';

describe('ExchangeUrlBuilderService', () => {
  const builder = new ExchangeUrlBuilderService();

  it('builds exact direct spot trade URLs for all 10 exchanges', () => {
    const expected: Record<ExchangeId, string> = {
      binance: 'https://www.binance.com/en/trade/ENS_USDT?type=spot',
      okx: 'https://www.okx.com/trade-spot/ens-usdt',
      bybit: 'https://www.bybit.com/en/trade/spot/ENS/USDT',
      gateio: 'https://www.gate.io/trade/ENS_USDT',
      coinbase: 'https://www.coinbase.com/advanced-trade/spot/ENS-USDT',
      bitget: 'https://www.bitget.com/spot/ENSUSDT',
      kraken: 'https://pro.kraken.com/app/trade/ens-usdt',
      kucoin: 'https://www.kucoin.com/trade/ENS-USDT',
      mexc: 'https://www.mexc.com/exchange/ENS_USDT',
      cryptocom: 'https://crypto.com/exchange/trade/ENS_USDT',
    };

    for (const [exchange, expectedUrl] of Object.entries(expected) as Array<[ExchangeId, string]>) {
      expect(builder.buildSpotTradeUrl(exchange, 'ENS-USDT')).toBe(expectedUrl);
    }
  });

  it('throws on invalid pair format', () => {
    expect(() => builder.buildSpotTradeUrl('binance', 'invalid')).toThrow();
  });
});
