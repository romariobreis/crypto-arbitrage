import ccxt, { type Exchange as CcxtExchange, type Ticker } from 'ccxt';
import { type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';
import {
  type RestFallbackPort,
  type RestFallbackResult,
} from '../../domain/ports/market-data-source.port.js';
import { PairNormalizerService } from '../../domain/services/pair-normalizer.service.js';

const CCXT_EXCHANGE_MAP: Record<ExchangeId, string> = {
  binance: 'binance',
  okx: 'okx',
  bybit: 'bybit',
  gateio: 'gate',
  coinbase: 'coinbaseexchange',
  bitget: 'bitget',
  kraken: 'kraken',
  kucoin: 'kucoin',
  mexc: 'mexc',
  cryptocom: 'cryptocom',
};

export interface CcxtTickerClient {
  fetchTickers(): Promise<Record<string, Ticker>>;
}

function createCcxtClient(exchange: ExchangeId): CcxtTickerClient {
  const ccxtId = CCXT_EXCHANGE_MAP[exchange];
  const ExchangeCtor = (
    ccxt as unknown as Record<
      string,
      (new (opts: Record<string, unknown>) => CcxtExchange) | undefined
    >
  )[ccxtId];
  if (!ExchangeCtor) {
    throw new Error(`Unsupported CCXT exchange id: ${ccxtId}`);
  }
  return new ExchangeCtor({
    enableRateLimit: true,
    options: { defaultType: 'spot' },
  });
}

export class CcxtRestFallbackAdapter implements RestFallbackPort {
  readonly exchange: ExchangeId;
  private readonly normalizer: PairNormalizerService;
  private readonly clientFactory: () => CcxtTickerClient;
  private client: CcxtTickerClient | null = null;

  constructor(
    exchange: ExchangeId,
    options: {
      normalizer?: PairNormalizerService;
      client?: CcxtTickerClient;
    } = {},
  ) {
    this.exchange = exchange;
    this.normalizer = options.normalizer ?? new PairNormalizerService();
    this.clientFactory = options.client
      ? () => options.client!
      : () => createCcxtClient(this.exchange);
  }

  async fetchAllTickers(): Promise<RestFallbackResult> {
    if (!this.client) {
      this.client = this.clientFactory();
    }

    const startMs = Date.now();
    const rawTickers = await this.client.fetchTickers();
    const latencyMs = Math.max(0, Date.now() - startMs);
    const nowMs = Date.now();

    const ticks: NormalizedTickEvent[] = [];
    for (const [symbol, ticker] of Object.entries(rawTickers)) {
      const pair = this.normalizer.normalize(this.exchange, ticker.symbol || symbol);
      if (!pair) {
        continue;
      }

      const bid = ticker.bid;
      const ask = ticker.ask;
      if (
        typeof bid !== 'number' ||
        typeof ask !== 'number' ||
        !Number.isFinite(bid) ||
        !Number.isFinite(ask) ||
        bid <= 0 ||
        ask <= 0
      ) {
        continue;
      }

      const bidQty =
        typeof ticker.bidVolume === 'number' &&
        Number.isFinite(ticker.bidVolume) &&
        ticker.bidVolume >= 0
          ? ticker.bidVolume
          : 0;
      const askQty =
        typeof ticker.askVolume === 'number' &&
        Number.isFinite(ticker.askVolume) &&
        ticker.askVolume >= 0
          ? ticker.askVolume
          : 0;

      let volume24hUsd: number | null = null;
      if (
        typeof ticker.quoteVolume === 'number' &&
        Number.isFinite(ticker.quoteVolume) &&
        ticker.quoteVolume >= 0
      ) {
        volume24hUsd = ticker.quoteVolume;
      } else if (
        typeof ticker.baseVolume === 'number' &&
        Number.isFinite(ticker.baseVolume) &&
        ticker.baseVolume >= 0 &&
        typeof ticker.last === 'number' &&
        Number.isFinite(ticker.last) &&
        ticker.last > 0
      ) {
        volume24hUsd = ticker.baseVolume * ticker.last;
      }

      const ts =
        typeof ticker.timestamp === 'number' &&
        Number.isFinite(ticker.timestamp) &&
        ticker.timestamp > 0
          ? Math.trunc(ticker.timestamp)
          : nowMs;

      ticks.push({
        exchange: this.exchange,
        pair,
        bid,
        ask,
        bidQty,
        askQty,
        volume24hUsd,
        source: 'ccxt_rest_fallback',
        timestampMs: ts,
      });
    }

    return { ticks, latencyMs };
  }
}
