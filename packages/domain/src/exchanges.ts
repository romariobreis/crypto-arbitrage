export const EXCHANGE_IDS = [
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
] as const;

export type ExchangeId = (typeof EXCHANGE_IDS)[number];

const EXCHANGE_SET: ReadonlySet<string> = new Set(EXCHANGE_IDS);

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}
