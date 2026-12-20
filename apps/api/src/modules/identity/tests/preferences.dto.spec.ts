import { describe, expect, it } from 'vitest';
import { UpdatePreferencesSchema } from '../infra/http/dto/preferences.dto.js';

describe('UpdatePreferencesSchema', () => {
  it('accepts opportunity IDs and legacy pair entries in favoritePairs', () => {
    const parsed = UpdatePreferencesSchema.safeParse({
      favoritePairs: ['ENS-USDT:okx:gateio', 'BTC-USDT'],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects malformed favoritePairs entries', () => {
    for (const bad of ['btc_usdt', 'ENS-USDT:OKX:GATEIO', 'ENS-USDT:okx', 'ENS-USDT:okx:']) {
      const parsed = UpdatePreferencesSchema.safeParse({ favoritePairs: [bad] });
      expect(parsed.success).toBe(false);
    }
  });
});
