import { describe, expect, it } from 'vitest';
import {
  DepthBandResultSchema,
  ExchangeHealthSchema,
  ExchangeMetadataSnapshotSchema,
  NormalizedTickEventSchema,
  OpportunityEventSchema,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from './index.js';

describe('@arb/contracts', () => {
  describe('Redis keys and channels', () => {
    it('builds deterministic Redis channels and keys', () => {
      expect(REDIS_CHANNELS.TICK_UPDATES).toBe('arb:ticks');
      expect(REDIS_CHANNELS.OPPORTUNITY_UPDATES).toBe('arb:opportunities');
      expect(REDIS_KEYS.TICK_HASH('binance')).toBe('arb:cache:ticks:binance');
      expect(REDIS_KEYS.METADATA_HASH('okx')).toBe('arb:cache:metadata:okx');
      expect(REDIS_KEYS.ORDERBOOK('bybit', 'BTC-USDT')).toBe('arb:cache:book:bybit:BTC-USDT');
      expect(REDIS_KEYS.EXCHANGE_HEALTH('kraken')).toBe('arb:health:kraken');
      expect(REDIS_KEYS.FX_USDT_BRL).toBe('arb:cache:fx:usdt-brl');
      expect(REDIS_KEYS.OPPORTUNITIES_HASH).toBe('arb:cache:opportunities');
    });
  });

  describe('NormalizedTickEventSchema', () => {
    const validTick = {
      exchange: 'binance',
      pair: 'BTC-USDT',
      bid: 90000.5,
      ask: 90010.2,
      bidQty: 1.5,
      askQty: 2.1,
      volume24hUsd: 125000000,
      source: 'ws_direct',
      timestampMs: 1733570000000,
    };

    it('accepts a valid tick event', () => {
      expect(NormalizedTickEventSchema.parse(validTick)).toEqual(validTick);
    });

    it('rejects negative prices, lowercase pairs, and unknown exchanges', () => {
      expect(() => NormalizedTickEventSchema.parse({ ...validTick, bid: -10 })).toThrow();
      expect(() => NormalizedTickEventSchema.parse({ ...validTick, pair: 'btc-usdt' })).toThrow();
      expect(() => NormalizedTickEventSchema.parse({ ...validTick, exchange: 'htx' })).toThrow();
    });
  });

  describe('ExchangeMetadataSnapshotSchema', () => {
    const validMeta = {
      exchange: 'okx',
      coin: 'ENS',
      takerFeeRate: 0.001,
      estimated: false,
      networks: [
        {
          network: 'ERC20',
          rawNetwork: 'ETH',
          depositEnabled: true,
          withdrawEnabled: true,
          withdrawFee: 0.05,
          minWithdraw: 0.01,
          confirmations: 12,
        },
      ],
      updatedAtMs: 1733570000000,
    };

    it('accepts valid metadata snapshot and rejects negative fees', () => {
      expect(ExchangeMetadataSnapshotSchema.parse(validMeta)).toEqual(validMeta);
      expect(() =>
        ExchangeMetadataSnapshotSchema.parse({ ...validMeta, takerFeeRate: -0.01 }),
      ).toThrow();
    });

    it('accepts legacy metadata snapshots without optional estimated fee flags', () => {
      const legacyFalse = ExchangeMetadataSnapshotSchema.parse({
        ...validMeta,
        estimated: false,
      });
      const legacyTrue = ExchangeMetadataSnapshotSchema.parse({
        ...validMeta,
        estimated: true,
      });

      expect(legacyFalse.estimated).toBe(false);
      expect(legacyFalse.takerFeeEstimated).toBeUndefined();
      expect(legacyFalse.networks[0]?.withdrawFeeEstimated).toBeUndefined();
      expect(legacyTrue.estimated).toBe(true);
      expect(legacyTrue.takerFeeEstimated).toBeUndefined();
      expect(legacyTrue.networks[0]?.withdrawFeeEstimated).toBeUndefined();
    });
  });

  describe('DepthBandResultSchema & OpportunityEventSchema', () => {
    const validBand = {
      notional: 1000,
      vwapBuy: 2.8785,
      vwapSell: 3.012,
      effectiveSpread: 4.64,
      insufficientLiquidity: false,
      filledNotionalBuy: 1000,
      filledNotionalSell: 1000,
      bookExhaustedBuy: false,
      bookExhaustedSell: false,
    };

    const validOpp = {
      id: 'ENS-USDT:okx:gateio',
      pair: 'ENS-USDT',
      buyExchange: 'okx',
      sellExchange: 'gateio',
      buyAsk: 2.877,
      sellBid: 3.0315,
      grossSpreadPct: 5.37,
      netSpreadPct: 5.16,
      netProfitUsd: 51.6,
      referenceNotionalUsd: 1000,
      liquidityBuyUsd: 633300,
      liquiditySellUsd: 1910000,
      executable: true,
      infeasibleReason: null,
      recommendedNetwork: 'ERC20',
      compatibleNetworks: ['ERC20'],
      estimatedFees: false,
      depth: [validBand],
      updatedAtMs: 1733570000000,
    };

    it('accepts valid depth band and opportunity event', () => {
      expect(DepthBandResultSchema.parse(validBand)).toEqual(validBand);
      expect(OpportunityEventSchema.parse(validOpp)).toEqual(validOpp);
    });

    it('rejects malformed opportunity events', () => {
      expect(() =>
        OpportunityEventSchema.parse({
          ...validOpp,
          executable: false,
          infeasibleReason: 'UNKNOWN',
        }),
      ).toThrow();
    });
  });

  describe('ExchangeHealthSchema', () => {
    it('accepts valid exchange health snapshot and rejects invalid status', () => {
      const validHealth = {
        exchange: 'bybit',
        status: 'healthy',
        activeSource: 'ws_direct',
        wsState: 'connected',
        reconnectCount: 0,
        stalenessSeconds: 1.2,
        symbolCount: 450,
        staleSymbolCount: 0,
        restLatencyP50Ms: null,
        restLatencyP95Ms: null,
        updatedAtMs: 1733570000000,
      };
      expect(ExchangeHealthSchema.parse(validHealth)).toEqual(validHealth);
      expect(() => ExchangeHealthSchema.parse({ ...validHealth, status: 'broken' })).toThrow();
    });
  });
});
