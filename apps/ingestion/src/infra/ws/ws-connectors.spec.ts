import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { EXCHANGE_IDS } from '@arb/domain';
import { NormalizedTickEventSchema } from '@arb/contracts';
import { computeReconnectDelayMs } from './base-ws.connector.js';
import {
  BinanceWsConnector,
  BitgetWsConnector,
  BybitWsConnector,
  CoinbaseWsConnector,
  CryptocomWsConnector,
  GateioWsConnector,
  KrakenWsConnector,
  KucoinWsConnector,
  MexcWsConnector,
  OkxWsConnector,
  createWsConnector,
} from './index.js';
import {
  BINANCE_TICKER_FIXTURE,
  BITGET_TICKER_FIXTURE,
  BYBIT_TICKER_FIXTURE,
  COINBASE_TICKER_FIXTURE,
  CRYPTOCOM_TICKER_FIXTURE,
  GATEIO_TICKER_FIXTURE,
  KRAKEN_TICKER_FIXTURE,
  KUCOIN_TICKER_FIXTURE,
  MEXC_TICKER_FIXTURE,
  OKX_TICKER_FIXTURE,
} from './__fixtures__/exchange-tickers.fixtures.js';

describe('WS Connectors (Batch 1 & Batch 2)', () => {
  it('registers a WS connector for all 10 EXCHANGE_IDS', () => {
    for (const exchange of EXCHANGE_IDS) {
      const connector = createWsConnector(exchange);
      expect(connector.exchange).toBe(exchange);
    }
  });

  it('computes exponential reconnect backoff 1s -> 2s -> 4s -> 8s -> 16s max + jitter', () => {
    expect(computeReconnectDelayMs(0, () => 0)).toBe(1_000);
    expect(computeReconnectDelayMs(1, () => 0)).toBe(2_000);
    expect(computeReconnectDelayMs(2, () => 0)).toBe(4_000);
    expect(computeReconnectDelayMs(3, () => 0)).toBe(8_000);
    expect(computeReconnectDelayMs(4, () => 0)).toBe(16_000);
    expect(computeReconnectDelayMs(5, () => 0)).toBe(16_000);
    expect(computeReconnectDelayMs(0, () => 0.5)).toBe(1_125);
  });

  describe('batch1: Binance, OKX, Bybit, Gate.io, Coinbase', () => {
    it.each([
      ['binance', new BinanceWsConnector(), BINANCE_TICKER_FIXTURE],
      ['okx', new OkxWsConnector(), OKX_TICKER_FIXTURE],
      ['bybit', new BybitWsConnector(), BYBIT_TICKER_FIXTURE],
      ['gateio', new GateioWsConnector(), GATEIO_TICKER_FIXTURE],
      ['coinbase', new CoinbaseWsConnector(), COINBASE_TICKER_FIXTURE],
    ] as const)(
      '%s parses recorded fixture into valid NormalizedTickEvent',
      (exchange, connector, fixture) => {
        if (exchange === 'binance') {
          connector.updateVolumeCache(new Map([['BTC-USDT', 1_500_000_000]]));
        }
        const ticks = connector.parseMessage(fixture);
        expect(ticks).toHaveLength(1);
        const tick = ticks[0]!;
        expect(tick.exchange).toBe(exchange);
        expect(tick.pair).toBe(exchange === 'coinbase' ? 'BTC-USD' : 'BTC-USDT');
        expect(tick.source).toBe('ws_direct');
        expect(NormalizedTickEventSchema.safeParse(tick).success).toBe(true);
      },
    );

    it('batch1 safely ignores heartbeats, acks, and malformed payloads', () => {
      const connectors = [
        new BinanceWsConnector(),
        new OkxWsConnector(),
        new BybitWsConnector(),
        new GateioWsConnector(),
        new CoinbaseWsConnector(),
      ];

      for (const connector of connectors) {
        expect(connector.parseMessage(null)).toEqual([]);
        expect(connector.parseMessage({ event: 'subscribe', success: true })).toEqual([]);
        expect(connector.parseMessage({ op: 'pong' })).toEqual([]);
        expect(connector.parseMessage({ bad: 'payload' })).toEqual([]);
      }
    });
  });

  describe('batch2: Bitget, Kraken, KuCoin, MEXC, Crypto.com', () => {
    it.each([
      ['bitget', new BitgetWsConnector(), BITGET_TICKER_FIXTURE],
      ['kraken', new KrakenWsConnector(), KRAKEN_TICKER_FIXTURE],
      ['kucoin', new KucoinWsConnector(), KUCOIN_TICKER_FIXTURE],
      ['mexc', new MexcWsConnector(), MEXC_TICKER_FIXTURE],
      ['cryptocom', new CryptocomWsConnector(), CRYPTOCOM_TICKER_FIXTURE],
    ] as const)(
      '%s parses recorded fixture into valid NormalizedTickEvent',
      (exchange, connector, fixture) => {
        const ticks = connector.parseMessage(fixture);
        expect(ticks).toHaveLength(1);
        const tick = ticks[0]!;
        expect(tick.exchange).toBe(exchange);
        expect(tick.pair).toBe('BTC-USDT');
        expect(tick.source).toBe('ws_direct');
        expect(NormalizedTickEventSchema.safeParse(tick).success).toBe(true);
      },
    );

    it('KuCoin connector acquires bullet-public token and builds WS URL', async () => {
      const connector = new KucoinWsConnector(async () => ({
        wsUrl: 'wss://ws-api-spot.kucoin.com/?token=mock-token',
        pingIntervalMs: 18_000,
      }));
      // Verify getWsUrl via protected access in test
      const wsUrl = await (connector as unknown as { getWsUrl: () => Promise<string> }).getWsUrl();
      expect(wsUrl).toBe('wss://ws-api-spot.kucoin.com/?token=mock-token');
    });

    it('batch2 safely ignores heartbeats, acks, and malformed payloads', () => {
      const connectors = [
        new BitgetWsConnector(),
        new KrakenWsConnector(),
        new KucoinWsConnector(),
        new MexcWsConnector(),
        new CryptocomWsConnector(),
      ];

      for (const connector of connectors) {
        expect(connector.parseMessage(null)).toEqual([]);
        expect(connector.parseMessage({ event: 'pong' })).toEqual([]);
        expect(connector.parseMessage({ type: 'welcome' })).toEqual([]);
        expect(connector.parseMessage({ method: 'public/heartbeat' })).toEqual([]);
      }
    });

    it('Kraken subscribes with v2 BTC/USD and BTC/USDT symbols (not XBT)', () => {
      const connector = new KrakenWsConnector(['BTC-USD', 'BTC-USDT', 'ETH-USDT']);
      const msgs = (
        connector as unknown as {
          getSubscribeMessages: () => Array<{ params: { symbol: string[] } }>;
        }
      ).getSubscribeMessages();
      expect(msgs[0]?.params.symbol).toEqual(['BTC/USD', 'BTC/USDT', 'ETH/USDT']);
    });

    it('Crypto.com echoes server id on public/heartbeat', () => {
      const connector = new CryptocomWsConnector();
      const sendSpy = vi.fn();
      (connector as unknown as { ws: { readyState: number; send: (data: string) => void } }).ws = {
        readyState: WebSocket.OPEN,
        send: sendSpy,
      };

      const ticks = connector.parseMessage({ id: 987654, method: 'public/heartbeat' });
      expect(ticks).toEqual([]);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(sendSpy.mock.calls[0]![0] as string)).toEqual({
        id: 987654,
        method: 'public/respond-heartbeat',
      });
    });

    it('MEXC uses wbs-api.mexc.com/ws and ignores non-JSON/binary frames without throwing', () => {
      const connector = new MexcWsConnector();
      const url = (connector as unknown as { getWsUrl: () => string }).getWsUrl();
      expect(url).toBe('wss://wbs-api.mexc.com/ws');

      const shouldIgnore = (
        connector as unknown as {
          shouldIgnoreRawFrame: (data: Buffer | string, isBinary: boolean) => boolean;
        }
      ).shouldIgnoreRawFrame.bind(connector);

      expect(shouldIgnore(Buffer.from([0x08, 0x01, 0x12]), true)).toBe(true);
      expect(shouldIgnore('not-json-frame', false)).toBe(true);
      expect(shouldIgnore('{"c":"spot@public.bookTicker.v3.api@BTCUSDT"}', false)).toBe(false);
      expect(connector.parseMessage('not-json')).toEqual([]);
    });
  });
});
