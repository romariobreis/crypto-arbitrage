import { type ExchangeId } from '@arb/domain';

export const EXCHANGE_BOOK_LEVEL_LIMITS: Record<ExchangeId, number> = {
  binance: 100,
  okx: 100,
  bybit: 100,
  gateio: 100,
  coinbase: 50,
  bitget: 100,
  kraken: 100,
  kucoin: 100,
  mexc: 50,
  cryptocom: 100,
};

export const CCXT_EXCHANGE_ID_MAP: Record<ExchangeId, string> = {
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
