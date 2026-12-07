import { describe, expect, it } from 'vitest';
import { type Ticker } from 'ccxt';
import { NormalizedTickEventSchema } from '@arb/contracts';
import { CcxtRestFallbackAdapter } from './ccxt-rest-fallback.adapter.js';
import { DirectRestFallbackAdapter } from './direct-rest-fallback.adapter.js';

describe('REST Failover Adapters', () => {
  describe('CcxtRestFallbackAdapter', () => {
    it('normalizes CCXT tickers, filters invalid/non-USD pairs, and computes volume24hUsd', async () => {
      const mockTickers: Record<string, Ticker> = {
        'BTC/USDT': {
          symbol: 'BTC/USDT',
          bid: 95000,
          ask: 95005,
          bidVolume: 1.5,
          askVolume: 0.9,
          quoteVolume: 1_200_000_000,
          timestamp: 1733577500000,
        } as Ticker,
        'ETH/USD': {
          symbol: 'ETH/USD',
          bid: 3400,
          ask: 3401,
          baseVolume: 10000,
          last: 3400.5,
        } as Ticker,
        'ETH/BTC': {
          symbol: 'ETH/BTC',
          bid: 0.035,
          ask: 0.036,
        } as Ticker,
        'BAD/USDT': {
          symbol: 'BAD/USDT',
          bid: 0,
          ask: 10,
        } as Ticker,
      };

      const adapter = new CcxtRestFallbackAdapter('kraken', {
        client: {
          fetchTickers: async () => mockTickers,
        },
      });

      const result = await adapter.fetchAllTickers();
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.ticks).toHaveLength(2);
      expect(result.ticks[0]?.pair).toBe('BTC-USDT');
      expect(result.ticks[0]?.source).toBe('ccxt_rest_fallback');
      expect(result.ticks[1]?.pair).toBe('ETH-USD');
      expect(result.ticks[1]?.volume24hUsd).toBe(34_005_000);
      for (const tick of result.ticks) {
        expect(NormalizedTickEventSchema.safeParse(tick).success).toBe(true);
      }
    });
  });

  describe('DirectRestFallbackAdapter', () => {
    const restPayloads = [
      [
        'binance',
        [
          {
            symbol: 'BTCUSDT',
            bidPrice: '95000',
            askPrice: '95001',
            bidQty: '1',
            askQty: '2',
            quoteVolume: '500000000',
          },
        ],
      ],
      [
        'okx',
        {
          data: [
            {
              instId: 'BTC-USDT',
              bidPx: '95000',
              askPx: '95001',
              bidSz: '1',
              askSz: '2',
              volCcy24h: '500000000',
            },
          ],
        },
      ],
      [
        'bybit',
        {
          result: {
            list: [
              {
                symbol: 'BTCUSDT',
                bid1Price: '95000',
                ask1Price: '95001',
                bid1Size: '1',
                ask1Size: '2',
                turnover24h: '500000000',
              },
            ],
          },
        },
      ],
      [
        'gateio',
        [
          {
            currency_pair: 'BTC_USDT',
            highest_bid: '95000',
            lowest_ask: '95001',
            quote_volume: '500000000',
          },
        ],
      ],
      ['coinbase', { bid: '95000', ask: '95001', volume: '5000', price: '95000.5' }],
      [
        'bitget',
        {
          data: [
            {
              symbol: 'BTCUSDT',
              bidPr: '95000',
              askPr: '95001',
              bidSz: '1',
              askSz: '2',
              quoteVolume: '500000000',
            },
          ],
        },
      ],
      [
        'kraken',
        {
          result: {
            XXBTZUSD: {
              b: ['95000', '1'],
              a: ['95001', '2'],
              v: ['100', '5000'],
              p: ['94900', '94950'],
            },
          },
        },
      ],
      [
        'kucoin',
        {
          data: {
            ticker: [{ symbol: 'BTC-USDT', buy: '95000', sell: '95001', volValue: '500000000' }],
          },
        },
      ],
      [
        'mexc',
        [
          {
            symbol: 'BTCUSDT',
            bidPrice: '95000',
            askPrice: '95001',
            bidQty: '1',
            askQty: '2',
            quoteVolume: '500000000',
          },
        ],
      ],
      [
        'cryptocom',
        { result: { data: [{ i: 'BTC_USDT', b: '95000', k: '95001', vv: '500000000' }] } },
      ],
    ] as const;

    it.each(restPayloads)('%s parses direct REST ticker response', async (exchange, payload) => {
      const requestedUrls: string[] = [];
      const adapter = new DirectRestFallbackAdapter(exchange, {
        coinbasePairs: ['BTC-USD'],
        fetchJson: async (url) => {
          requestedUrls.push(url);
          return payload;
        },
      });

      const result = await adapter.fetchAllTickers();
      expect(result.ticks).toHaveLength(1);
      const tick = result.ticks[0]!;
      expect(tick.exchange).toBe(exchange);
      expect(tick.source).toBe('direct_rest_fallback');
      expect(tick.bid).not.toBe(tick.ask);
      if (exchange === 'coinbase') {
        expect(requestedUrls).toEqual([
          'https://api.exchange.coinbase.com/products/BTC-USD/ticker',
        ]);
      }
      expect(NormalizedTickEventSchema.safeParse(tick).success).toBe(true);
    });
  });
});
