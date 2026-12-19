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

    it('Binance uses combined per-symbol bookTicker streams and filters out -USD pairs', () => {
      const connector = new BinanceWsConnector(['BTC-USD', 'ETH-USD', 'BTC-USDT', 'ETH-USDC']);
      const wsUrl = (connector as unknown as { getWsUrl: () => string }).getWsUrl();
      expect(wsUrl).toBe(
        'wss://stream.binance.com:9443/stream?streams=btcusdt@bookTicker/ethusdc@bookTicker',
      );

      const defaultConnector = new BinanceWsConnector();
      const defaultWsUrl = (defaultConnector as unknown as { getWsUrl: () => string }).getWsUrl();
      expect(defaultWsUrl).toMatch(/^wss:\/\/stream\.binance\.com:9443\/stream\?streams=.+/);
      expect(defaultWsUrl).not.toContain('btcusd@bookTicker');
      expect(defaultWsUrl).not.toContain('ethusd@bookTicker');
      expect(defaultWsUrl).toContain('btcusdt@bookTicker');
      expect(defaultWsUrl).toContain('ethusdt@bookTicker');
    });

    it('Binance parses combined stream bookTicker payload into valid NormalizedTickEvent', () => {
      const connector = new BinanceWsConnector();
      connector.updateVolumeCache(new Map([['BTC-USDT', 1_500_000_000]]));
      const ticks = connector.parseMessage({
        stream: 'btcusdt@bookTicker',
        data: {
          s: 'BTCUSDT',
          b: '95100.50',
          B: '1.25',
          a: '95101.20',
          A: '0.75',
        },
      });

      expect(ticks).toHaveLength(1);
      const tick = ticks[0]!;
      expect(tick).toMatchObject({
        exchange: 'binance',
        pair: 'BTC-USDT',
        bid: 95100.5,
        bidQty: 1.25,
        ask: 95101.2,
        askQty: 0.75,
        source: 'ws_direct',
      });
      expect(NormalizedTickEventSchema.safeParse(tick).success).toBe(true);
    });

    it('Binance throws when no valid USDT/USDC pairs remain', () => {
      expect(() => new BinanceWsConnector([])).toThrow(
        'BinanceWsConnector requires at least one valid USDT/USDC pair',
      );
      expect(() => new BinanceWsConnector(['BTC-USD', 'ETH-USD'])).toThrow(
        'BinanceWsConnector requires at least one valid USDT/USDC pair',
      );
    });

    it('Binance deduplicates duplicate pairs in getWsUrl()', () => {
      const connector = new BinanceWsConnector(['BTC-USDT', 'BTC-USDT', 'ETH-USDC', 'ETH-USDC']);
      const wsUrl = (connector as unknown as { getWsUrl: () => string }).getWsUrl();
      expect(wsUrl).toBe(
        'wss://stream.binance.com:9443/stream?streams=btcusdt@bookTicker/ethusdc@bookTicker',
      );
    });

    it('Binance parseMessage respects payload.E, ignores malformed msg.data, and rejects invalid prices', () => {
      const connector = new BinanceWsConnector();
      const eventTime = 1734612832999;

      const ticks = connector.parseMessage({
        stream: 'btcusdt@bookTicker',
        data: {
          s: 'BTCUSDT',
          b: '95100.50',
          B: '1.25',
          a: '95101.20',
          A: '0.75',
          E: eventTime,
        },
      });
      expect(ticks).toHaveLength(1);
      expect(ticks[0]!.timestampMs).toBe(eventTime);

      expect(connector.parseMessage({ stream: 'btcusdt@bookTicker', data: null })).toEqual([]);
      expect(connector.parseMessage({ stream: 'btcusdt@bookTicker', data: [] })).toEqual([]);
      expect(connector.parseMessage({ stream: 'btcusdt@bookTicker', data: 'bad' })).toEqual([]);

      expect(
        connector.parseMessage({
          stream: 'btcusdt@bookTicker',
          data: {
            s: 'BTCUSDT',
            b: '0',
            B: '1.25',
            a: '95101.20',
            A: '0.75',
            E: eventTime,
          },
        }),
      ).toEqual([]);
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

    it('MEXC uses wbs-api.mexc.com/ws, subscribes to pb bookTicker, and decodes binary protobuf', () => {
      const connector = new MexcWsConnector();
      const url = (connector as unknown as { getWsUrl: () => string }).getWsUrl();
      expect(url).toBe('wss://wbs-api.mexc.com/ws');

      const msgs = (
        connector as unknown as { getSubscribeMessages: () => Array<{ params: string[] }> }
      ).getSubscribeMessages();
      const params = msgs[0]!.params;
      expect(
        params.every((p) => p.startsWith('spot@public.aggre.bookTicker.v3.api.pb@100ms@')),
      ).toBe(true);
      expect(params.some((p) => p.endsWith('BTCUSD') || p.endsWith('ETHUSD'))).toBe(false);

      const shouldIgnore = (
        connector as unknown as {
          shouldIgnoreRawFrame: (data: Buffer | string, isBinary: boolean) => boolean;
        }
      ).shouldIgnoreRawFrame.bind(connector);
      expect(shouldIgnore(Buffer.from([0x08, 0x01, 0x12]), true)).toBe(false);
      expect(shouldIgnore('not-json-frame', false)).toBe(true);
      expect(shouldIgnore('{"c":"spot@public.bookTicker.v3.api@BTCUSDT"}', false)).toBe(false);
      expect(connector.parseMessage('not-json')).toEqual([]);

      const encodeVarint = (val: bigint): Buffer => {
        const bytes: number[] = [];
        let v = val;
        do {
          let b = Number(v & 0x7fn);
          v >>= 7n;
          if (v > 0n) b |= 0x80;
          bytes.push(b);
        } while (v > 0n);
        return Buffer.from(bytes);
      };
      const encodeStringField = (fieldNum: number, value: string): Buffer => {
        const data = Buffer.from(value, 'utf8');
        return Buffer.concat([
          encodeVarint(BigInt((fieldNum << 3) | 2)),
          encodeVarint(BigInt(data.length)),
          data,
        ]);
      };
      const encodeVarintField = (fieldNum: number, value: bigint): Buffer =>
        Buffer.concat([encodeVarint(BigInt((fieldNum << 3) | 0)), encodeVarint(value)]);
      const encodeSubmessage = (fieldNum: number, body: Buffer): Buffer =>
        Buffer.concat([
          encodeVarint(BigInt((fieldNum << 3) | 2)),
          encodeVarint(BigInt(body.length)),
          body,
        ]);

      const tickerBody = Buffer.concat([
        encodeStringField(1, '95100.50'),
        encodeStringField(2, '1.25'),
        encodeStringField(3, '95101.20'),
        encodeStringField(4, '0.75'),
      ]);
      const sendTime = 1734612832123n;
      const wrapper = Buffer.concat([
        encodeStringField(1, 'spot@public.aggre.bookTicker.v3.api.pb@100ms@BTCUSDT'),
        encodeStringField(3, 'BTCUSDT'),
        encodeVarintField(5, 1734612832100n),
        encodeVarintField(6, sendTime),
        encodeVarintField(99, 42n), // unknown varint field skipped safely
        encodeSubmessage(315, tickerBody),
      ]);

      const parseRawFrame = (
        connector as unknown as {
          parseRawFrame: (data: Buffer, isBinary: boolean) => unknown[] | null;
        }
      ).parseRawFrame.bind(connector);

      expect(parseRawFrame(Buffer.from('{}'), false)).toBeNull();
      const ticks = parseRawFrame(wrapper, true);
      expect(ticks).toHaveLength(1);
      expect(ticks![0]).toMatchObject({
        exchange: 'mexc',
        pair: 'BTC-USDT',
        bid: 95100.5,
        bidQty: 1.25,
        ask: 95101.2,
        askQty: 0.75,
        timestampMs: Number(sendTime),
        source: 'ws_direct',
      });
    });

    it.each([
      ['empty buffer', Buffer.alloc(0)],
      ['truncated varint', Buffer.from([0x08, 0x80])],
      [
        '10+ byte varint',
        Buffer.from([0x08, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]),
      ],
      ['length exceeding buffer', Buffer.from([0x0a, 0x10, 0x41])],
      ['invalid wire type 3', Buffer.from([(1 << 3) | 3])],
      ['invalid wire type 4', Buffer.from([(1 << 3) | 4])],
      ['invalid wire type 7', Buffer.from([(1 << 3) | 7])],
      [
        'huge length varint',
        Buffer.from([0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]),
      ],
    ])('MEXC returns [] and increments error count on malformed protobuf: %s', (_label, buf) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const connector = new MexcWsConnector();
        const parseRawFrame = (
          connector as unknown as {
            parseRawFrame: (data: Buffer, isBinary: boolean) => unknown[] | null;
          }
        ).parseRawFrame.bind(connector);

        expect(connector.getErrorCount()).toBe(0);
        expect(parseRawFrame(buf, true)).toEqual([]);
        expect(connector.getErrorCount()).toBe(1);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('Bybit filters -USD pairs, chunks orderbook.1.* subscribe to <=10 args, and parses orderbook.1', () => {
      const connector = new BybitWsConnector();
      const msgs = (
        connector as unknown as {
          getSubscribeMessages: () => Array<{ op: string; args: string[] }>;
        }
      ).getSubscribeMessages();

      expect(msgs.length).toBeGreaterThanOrEqual(2);
      const allArgs = msgs.flatMap((m) => {
        expect(m.op).toBe('subscribe');
        expect(m.args.length).toBeLessThanOrEqual(10);
        return m.args;
      });
      expect(allArgs.every((a) => a.startsWith('orderbook.1.'))).toBe(true);
      expect(allArgs.some((a) => a.endsWith('BTCUSD') || a.endsWith('ETHUSD'))).toBe(false);

      const ticks = connector.parseMessage({
        topic: 'orderbook.1.BTCUSDT',
        ts: 1734612832000,
        data: {
          s: 'BTCUSDT',
          b: [['95000.1', '0.5']],
          a: [['95000.9', '0.3']],
        },
      });
      expect(ticks).toHaveLength(1);
      expect(ticks[0]).toMatchObject({
        exchange: 'bybit',
        pair: 'BTC-USDT',
        bid: 95000.1,
        bidQty: 0.5,
        ask: 95000.9,
        askQty: 0.3,
        timestampMs: 1734612832000,
        source: 'ws_direct',
      });
    });

    it('Bybit chunks 0, 10, and 11 pairs properly and ignores single-sided orderbook.1 deltas', () => {
      const makePairs = (count: number): string[] =>
        Array.from({ length: count }, (_, i) => `PAIR${i}-USDT`);

      const getMsgs = (c: BybitWsConnector): Array<{ op: string; args: string[] }> =>
        (
          c as unknown as {
            getSubscribeMessages: () => Array<{ op: string; args: string[] }>;
          }
        ).getSubscribeMessages();

      const msgs0 = getMsgs(new BybitWsConnector(makePairs(0)));
      expect(msgs0).toHaveLength(0);

      const msgs10 = getMsgs(new BybitWsConnector(makePairs(10)));
      expect(msgs10).toHaveLength(1);
      expect(msgs10[0]!.args).toHaveLength(10);

      const msgs11 = getMsgs(new BybitWsConnector(makePairs(11)));
      expect(msgs11).toHaveLength(2);
      expect(msgs11[0]!.args).toHaveLength(10);
      expect(msgs11[1]!.args).toHaveLength(1);
      expect(msgs11.flatMap((m) => m.args)).toHaveLength(11);

      const connector = new BybitWsConnector();
      expect(
        connector.parseMessage({
          topic: 'orderbook.1.BTCUSDT',
          ts: 1734612832000,
          data: { s: 'BTCUSDT', b: [], a: [['95000.9', '0.3']] },
        }),
      ).toEqual([]);
      expect(
        connector.parseMessage({
          topic: 'orderbook.1.BTCUSDT',
          ts: 1734612832000,
          data: { s: 'BTCUSDT', b: [['95000.1', '0.5']], a: [] },
        }),
      ).toEqual([]);
    });

    it('Coinbase defaults to Exchange-valid product_ids; Gate.io, Bitget, OKX filter out -USD pairs', () => {
      const coinbase = new CoinbaseWsConnector();
      const cbMsgs = (
        coinbase as unknown as { getSubscribeMessages: () => Array<{ product_ids: string[] }> }
      ).getSubscribeMessages();
      expect(cbMsgs[0]?.product_ids).toEqual([
        'BTC-USD',
        'ETH-USD',
        'SOL-USD',
        'XRP-USD',
        'DOGE-USD',
        'ADA-USD',
        'AVAX-USD',
        'LINK-USD',
        'BTC-USDT',
        'ETH-USDT',
        'SOL-USDT',
      ]);

      const gateio = new GateioWsConnector();
      const gateMsgs = (
        gateio as unknown as { getSubscribeMessages: () => Array<{ payload: string[] }> }
      ).getSubscribeMessages();
      expect(gateMsgs[0]?.payload.some((p) => p.endsWith('_USD'))).toBe(false);

      const bitget = new BitgetWsConnector();
      const bgMsgs = (
        bitget as unknown as {
          getSubscribeMessages: () => Array<{ args: Array<{ instId: string }> }>;
        }
      ).getSubscribeMessages();
      expect(bgMsgs[0]?.args.some((a) => a.instId.endsWith('USD'))).toBe(false);

      const okx = new OkxWsConnector();
      const okxMsgs = (
        okx as unknown as { getSubscribeMessages: () => Array<{ args: Array<{ instId: string }> }> }
      ).getSubscribeMessages();
      expect(okxMsgs[0]?.args.some((a) => a.instId.endsWith('-USD'))).toBe(false);
    });
  });
});
