import { type ExchangeId } from '@arb/domain';

export const REDIS_CHANNELS = {
  TICK_UPDATES: 'arb:ticks',
  OPPORTUNITY_UPDATES: 'arb:opportunities',
} as const;

export const REDIS_KEYS = {
  TICK_HASH: (exchange: ExchangeId): string => `arb:cache:ticks:${exchange}`,
  METADATA_HASH: (exchange: ExchangeId): string => `arb:cache:metadata:${exchange}`,
  ORDERBOOK: (exchange: ExchangeId, pair: string): string => `arb:cache:book:${exchange}:${pair}`,
  EXCHANGE_HEALTH: (exchange: ExchangeId): string => `arb:health:${exchange}`,
  FX_USDT_BRL: 'arb:cache:fx:usdt-brl',
  OPPORTUNITIES_HASH: 'arb:cache:opportunities',
} as const;
