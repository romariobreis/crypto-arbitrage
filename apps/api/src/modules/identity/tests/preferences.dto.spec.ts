import { EXCHANGE_IDS } from '@arb/domain';
import { describe, expect, it } from 'vitest';
import { UpdatePreferencesSchema } from '../infra/http/dto/preferences.dto.js';

describe('UpdatePreferencesSchema', () => {
  it('accepts valid opportunity IDs including numeric pairs', () => {
    const parsed = UpdatePreferencesSchema.safeParse({
      favoritePairs: ['ENS-USDT:okx:gateio', '1000PEPE-USDT:okx:gateio', 'BTC-USDT:binance:bybit'],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.favoritePairs).toEqual([
      'ENS-USDT:okx:gateio',
      '1000PEPE-USDT:okx:gateio',
      'BTC-USDT:binance:bybit',
    ]);
  });

  it('accepts all 10 EXCHANGE_IDS in both buy and sell positions', () => {
    expect(EXCHANGE_IDS).toHaveLength(10);
    const ids = EXCHANGE_IDS.map((ex, idx) => {
      const other = EXCHANGE_IDS[(idx + 1) % EXCHANGE_IDS.length]!;
      return `BTC-USDT:${ex}:${other}`;
    });
    const parsed = UpdatePreferencesSchema.safeParse({ favoritePairs: ids });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.favoritePairs).toEqual(ids);
  });

  it('deduplicates favoritePairs preserving first-seen order (including non-adjacent duplicates)', () => {
    const parsed = UpdatePreferencesSchema.safeParse({
      favoritePairs: [
        'ENS-USDT:okx:gateio',
        'BTC-USDT:binance:okx',
        'ETH-USDT:bybit:gateio',
        'ENS-USDT:okx:gateio',
        'BTC-USDT:binance:okx',
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.favoritePairs).toEqual([
      'ENS-USDT:okx:gateio',
      'BTC-USDT:binance:okx',
      'ETH-USDT:bybit:gateio',
    ]);
  });

  it('rejects non-array favoritePairs values', () => {
    for (const bad of ['ENS-USDT:okx:gateio', 123, {}, null, true]) {
      const parsed = UpdatePreferencesSchema.safeParse({ favoritePairs: bad });
      expect(parsed.success).toBe(false);
    }
  });

  it('rejects malformed, legacy bare-pair, invalid exchange, and self-route entries', () => {
    for (const bad of [
      'ENS-USDT',
      'btc_usdt',
      'ens-usdt:okx:gateio',
      'ENS-USDT:OKX:GATEIO',
      'ENS-USDT:okx',
      'ENS-USDT:okx:',
      'ENS-USDT:okx:gateio:extra',
      'ENS-USDT:okx:okx',
      'ENS-USDT:unknownex:gateio',
      'ENS-USDT:okx:unknownex',
      ' ENS-USDT:okx:gateio',
      'ENS-USDT:okx:gateio ',
      'ENS-USDT:okx:gateio\n',
    ]) {
      const parsed = UpdatePreferencesSchema.safeParse({ favoritePairs: [bad] });
      expect(parsed.success, `expected "${bad}" to fail`).toBe(false);
    }
  });

  it('enforces max 64 characters per favoritePairs entry', () => {
    const len64 = `${'A'.repeat(48)}-USDT:okx:gateio`;
    const len65 = `${'A'.repeat(49)}-USDT:okx:gateio`;
    expect(len64).toHaveLength(64);
    expect(len65).toHaveLength(65);
    expect(UpdatePreferencesSchema.safeParse({ favoritePairs: [len64] }).success).toBe(true);
    expect(UpdatePreferencesSchema.safeParse({ favoritePairs: [len65] }).success).toBe(false);
  });

  it('enforces max 100 entries in favoritePairs (100 passes, 101 including duplicate fails)', () => {
    const makeList = (count: number) =>
      Array.from({ length: count }, (_, i) => `TOKEN${i}-USDT:okx:gateio`);
    expect(UpdatePreferencesSchema.safeParse({ favoritePairs: makeList(100) }).success).toBe(true);
    expect(UpdatePreferencesSchema.safeParse({ favoritePairs: makeList(101) }).success).toBe(false);
    expect(
      UpdatePreferencesSchema.safeParse({
        favoritePairs: [...makeList(100), 'TOKEN0-USDT:okx:gateio'],
      }).success,
    ).toBe(false);
  });
});
