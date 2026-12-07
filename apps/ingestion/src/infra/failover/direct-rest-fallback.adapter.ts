import { request } from 'undici';
import { type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';
import {
  type RestFallbackPort,
  type RestFallbackResult,
} from '../../domain/ports/market-data-source.port.js';
import { PairNormalizerService } from '../../domain/services/pair-normalizer.service.js';

export type HttpJsonFetcher = (url: string) => Promise<unknown>;

async function defaultHttpJsonFetcher(url: string): Promise<unknown> {
  const { statusCode, body } = await request(url, {
    method: 'GET',
    headersTimeout: 5_000,
    bodyTimeout: 5_000,
  });
  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`HTTP ${statusCode} from ${url}`);
  }
  return body.json();
}

const DEFAULT_COINBASE_PAIRS = [
  'BTC-USD',
  'ETH-USD',
  'SOL-USD',
  'BTC-USDT',
  'ETH-USDT',
  'BTC-USDC',
  'ETH-USDC',
] as const;

const DIRECT_REST_URLS: Record<ExchangeId, string> = {
  binance: 'https://api.binance.com/api/v3/ticker/24hr',
  okx: 'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
  bybit: 'https://api.bybit.com/v5/market/tickers?category=spot',
  gateio: 'https://api.gateio.ws/api/v4/spot/tickers',
  coinbase: 'https://api.exchange.coinbase.com/products/{id}/ticker',
  bitget: 'https://api.bitget.com/api/v2/spot/market/tickers',
  kraken: 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,XBTUSDT,ETHUSD,ETHUSDT,SOLUSDT',
  kucoin: 'https://api.kucoin.com/api/v1/market/allTickers',
  mexc: 'https://api.mexc.com/api/v3/ticker/24hr',
  cryptocom: 'https://api.crypto.com/exchange/v1/public/get-tickers',
};

export class DirectRestFallbackAdapter implements RestFallbackPort {
  readonly exchange: ExchangeId;
  private readonly normalizer: PairNormalizerService;
  private readonly fetchJson: HttpJsonFetcher;
  private readonly coinbasePairs: readonly string[];

  constructor(
    exchange: ExchangeId,
    options: {
      normalizer?: PairNormalizerService;
      fetchJson?: HttpJsonFetcher;
      coinbasePairs?: readonly string[];
    } = {},
  ) {
    this.exchange = exchange;
    this.normalizer = options.normalizer ?? new PairNormalizerService();
    this.fetchJson = options.fetchJson ?? defaultHttpJsonFetcher;
    this.coinbasePairs = options.coinbasePairs ?? DEFAULT_COINBASE_PAIRS;
  }

  async fetchAllTickers(): Promise<RestFallbackResult> {
    if (this.exchange === 'coinbase') {
      return this.fetchCoinbaseTickers();
    }

    const url = DIRECT_REST_URLS[this.exchange];
    if (!url) {
      throw new Error(`No direct REST URL configured for ${this.exchange}`);
    }
    const startMs = Date.now();
    const payload = await this.fetchJson(url);
    const latencyMs = Math.max(0, Date.now() - startMs);
    const ticks = this.parseResponse(payload, Date.now());
    return { ticks, latencyMs };
  }

  private async fetchCoinbaseTickers(): Promise<RestFallbackResult> {
    const startMs = Date.now();
    const results = await Promise.allSettled(
      this.coinbasePairs.map(async (pair) => {
        const url = `https://api.exchange.coinbase.com/products/${pair}/ticker`;
        const payload = await this.fetchJson(url);
        return { pair, payload };
      }),
    );

    const latencyMs = Math.max(0, Date.now() - startMs);
    const nowMs = Date.now();
    const ticks: NormalizedTickEvent[] = [];
    let firstError: unknown = null;
    let fulfilledCount = 0;

    for (const res of results) {
      if (res.status === 'fulfilled') {
        fulfilledCount += 1;
        const tick = this.parseCoinbaseTicker(res.value.pair, res.value.payload, nowMs);
        if (tick) {
          ticks.push(tick);
        }
      } else if (firstError === null) {
        firstError = res.reason;
      }
    }

    if (fulfilledCount === 0 && firstError !== null) {
      throw firstError instanceof Error ? firstError : new Error(String(firstError));
    }

    return { ticks, latencyMs };
  }

  private parseCoinbaseTicker(
    productId: string,
    payload: unknown,
    nowMs: number,
  ): NormalizedTickEvent | null {
    if (!payload || typeof payload !== 'object') {
      return null;
    }
    const item = payload as Record<string, unknown>;
    const vol24h = Number(item['volume']);
    const refPrice = Number(item['price'] ?? item['bid']);
    return this.buildTick(
      {
        rawSymbol: productId,
        bid: item['bid'],
        ask: item['ask'],
        bidQty: 0,
        askQty: 0,
        volume24hUsd:
          Number.isFinite(vol24h) && vol24h >= 0 && Number.isFinite(refPrice) && refPrice > 0
            ? vol24h * refPrice
            : null,
      },
      nowMs,
    );
  }

  parseResponse(payload: unknown, nowMs: number = Date.now()): NormalizedTickEvent[] {
    if (!payload || typeof payload !== 'object') {
      return [];
    }

    switch (this.exchange) {
      case 'binance':
      case 'mexc':
        return this.parseArrayTickers(payload, nowMs, (item) => ({
          rawSymbol: item['symbol'],
          bid: item['bidPrice'],
          ask: item['askPrice'],
          bidQty: item['bidQty'],
          askQty: item['askQty'],
          volume24hUsd: item['quoteVolume'],
        }));
      case 'okx':
        return this.parseArrayTickers(
          (payload as Record<string, unknown>)['data'],
          nowMs,
          (item) => ({
            rawSymbol: item['instId'],
            bid: item['bidPx'],
            ask: item['askPx'],
            bidQty: item['bidSz'],
            askQty: item['askSz'],
            volume24hUsd: item['volCcy24h'],
          }),
        );
      case 'bybit': {
        const result = (payload as Record<string, unknown>)['result'] as
          Record<string, unknown> | undefined;
        return this.parseArrayTickers(result?.['list'], nowMs, (item) => ({
          rawSymbol: item['symbol'],
          bid: item['bid1Price'],
          ask: item['ask1Price'],
          bidQty: item['bid1Size'],
          askQty: item['ask1Size'],
          volume24hUsd: item['turnover24h'],
        }));
      }
      case 'gateio':
        return this.parseArrayTickers(payload, nowMs, (item) => ({
          rawSymbol: item['currency_pair'],
          bid: item['highest_bid'],
          ask: item['lowest_ask'],
          bidQty: 0,
          askQty: 0,
          volume24hUsd: item['quote_volume'],
        }));
      case 'coinbase': {
        const item = payload as Record<string, unknown>;
        if (typeof item['product_id'] !== 'string') {
          return [];
        }
        const tick = this.parseCoinbaseTicker(item['product_id'], item, nowMs);
        return tick ? [tick] : [];
      }
      case 'bitget':
        return this.parseArrayTickers(
          (payload as Record<string, unknown>)['data'],
          nowMs,
          (item) => ({
            rawSymbol: item['symbol'],
            bid: item['bidPr'],
            ask: item['askPr'],
            bidQty: item['bidSz'],
            askQty: item['askSz'],
            volume24hUsd: item['quoteVolume'],
          }),
        );
      case 'kraken': {
        const result = (payload as Record<string, unknown>)['result'] as
          Record<string, Record<string, unknown>> | undefined;
        if (!result || typeof result !== 'object') {
          return [];
        }
        const ticks: NormalizedTickEvent[] = [];
        for (const [symbol, data] of Object.entries(result)) {
          const b = Array.isArray(data['b']) ? data['b'][0] : undefined;
          const a = Array.isArray(data['a']) ? data['a'][0] : undefined;
          const bQty = Array.isArray(data['b']) ? data['b'][1] : 0;
          const aQty = Array.isArray(data['a']) ? data['a'][1] : 0;
          const v = Array.isArray(data['v']) ? Number(data['v'][1]) : NaN;
          const p = Array.isArray(data['p']) ? Number(data['p'][1]) : NaN;
          const tick = this.buildTick(
            {
              rawSymbol: symbol,
              bid: b,
              ask: a,
              bidQty: bQty,
              askQty: aQty,
              volume24hUsd: Number.isFinite(v) && Number.isFinite(p) ? v * p : null,
            },
            nowMs,
          );
          if (tick) {
            ticks.push(tick);
          }
        }
        return ticks;
      }
      case 'kucoin': {
        const data = (payload as Record<string, unknown>)['data'] as
          Record<string, unknown> | undefined;
        return this.parseArrayTickers(data?.['ticker'], nowMs, (item) => ({
          rawSymbol: item['symbol'],
          bid: item['buy'],
          ask: item['sell'],
          bidQty: 0,
          askQty: 0,
          volume24hUsd: item['volValue'],
        }));
      }
      case 'cryptocom': {
        const result = (payload as Record<string, unknown>)['result'] as
          Record<string, unknown> | undefined;
        return this.parseArrayTickers(result?.['data'], nowMs, (item) => ({
          rawSymbol: item['i'],
          bid: item['b'],
          ask: item['k'],
          bidQty: 0,
          askQty: 0,
          volume24hUsd: item['vv'],
        }));
      }
    }
  }

  private parseArrayTickers(
    list: unknown,
    nowMs: number,
    mapper: (item: Record<string, unknown>) => {
      rawSymbol: unknown;
      bid: unknown;
      ask: unknown;
      bidQty: unknown;
      askQty: unknown;
      volume24hUsd: unknown;
    },
  ): NormalizedTickEvent[] {
    if (!Array.isArray(list)) {
      return [];
    }
    const ticks: NormalizedTickEvent[] = [];
    for (const rawItem of list) {
      if (!rawItem || typeof rawItem !== 'object') {
        continue;
      }
      const mapped = mapper(rawItem as Record<string, unknown>);
      const tick = this.buildTick(mapped, nowMs);
      if (tick) {
        ticks.push(tick);
      }
    }
    return ticks;
  }

  private buildTick(
    mapped: {
      rawSymbol: unknown;
      bid: unknown;
      ask: unknown;
      bidQty: unknown;
      askQty: unknown;
      volume24hUsd: unknown;
    },
    nowMs: number,
  ): NormalizedTickEvent | null {
    if (typeof mapped.rawSymbol !== 'string') {
      return null;
    }
    const pair = this.normalizer.normalize(this.exchange, mapped.rawSymbol);
    if (!pair) {
      return null;
    }

    const bid = Number(mapped.bid);
    const ask = Number(mapped.ask);
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) {
      return null;
    }

    const bidQtyNum = Number(mapped.bidQty);
    const askQtyNum = Number(mapped.askQty);
    const volNum =
      mapped.volume24hUsd !== null &&
      mapped.volume24hUsd !== undefined &&
      mapped.volume24hUsd !== ''
        ? Number(mapped.volume24hUsd)
        : NaN;

    return {
      exchange: this.exchange,
      pair,
      bid,
      ask,
      bidQty: Number.isFinite(bidQtyNum) && bidQtyNum >= 0 ? bidQtyNum : 0,
      askQty: Number.isFinite(askQtyNum) && askQtyNum >= 0 ? askQtyNum : 0,
      volume24hUsd: Number.isFinite(volNum) && volNum >= 0 ? volNum : null,
      source: 'direct_rest_fallback',
      timestampMs: nowMs,
    };
  }
}
