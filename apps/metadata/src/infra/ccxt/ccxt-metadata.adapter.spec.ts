import { describe, expect, it, vi } from 'vitest';
import { type Clock, type Logger } from '@arb/domain';
import { NetworkNormalizerService } from '../../domain/services/network-normalizer.service.js';
import {
  CcxtMetadataAdapter,
  type CcxtCurrencyEntry,
  readExchangeCredentials,
} from './ccxt-metadata.adapter.js';
import {
  ConservativeFallbackTable,
  DEFAULT_TAKER_RATE,
  DEFAULT_WITHDRAWAL_USD,
} from './conservative-fallback.table.js';

const NOOP_LOGGER: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const FIXED_CLOCK: Clock = {
  nowMs: () => 1_700_000_000_000,
  nowIso: () => '2023-11-14T22:13:20.000Z',
};

const BINANCE_FIXTURE: Record<string, CcxtCurrencyEntry> = {
  USDT: {
    code: 'USDT',
    active: true,
    networks: {
      TRX: {
        id: 'TRX',
        network: 'TRX',
        active: true,
        deposit: true,
        withdraw: true,
        fee: 1,
        limits: { withdraw: { min: 10 } },
        info: { minConfirm: 20 },
      },
      ETH: {
        id: 'ETH',
        network: 'ETH',
        active: true,
        deposit: true,
        withdraw: false,
        fee: 4.5,
        limits: { withdraw: { min: 20 } },
        info: { confirmations: '12' },
      },
    },
  },
  'INVALID-COIN': {
    code: 'INVALID-COIN',
    active: true,
  },
};

describe('CcxtMetadataAdapter', () => {
  it('parses CCXT currencies and trading fees with normalized networks', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {
        BINANCE_API_KEY: 'key-123',
        BINANCE_API_SECRET: 'sec-456',
      },
      () => ({
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.0008, maker: 0.0005 },
          'ETH/USDT': { taker: 0.001, maker: 0.0005 },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots).toHaveLength(1);
    const usdt = snapshots[0];
    expect(usdt?.coin).toBe('USDT');
    expect(usdt?.estimated).toBe(false);
    expect(usdt?.takerFeeRate).toBe(0.001);
    expect(usdt?.networks).toEqual([
      {
        network: 'TRC20',
        rawNetwork: 'TRX',
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee: 1,
        minWithdraw: 10,
        confirmations: 20,
      },
      {
        network: 'ERC20',
        rawNetwork: 'ETH',
        depositEnabled: true,
        withdrawEnabled: false,
        withdrawFee: 4.5,
        minWithdraw: 20,
        confirmations: 12,
      },
    ]);
  });

  it('uses default taker rate when credentials are absent or fetchTradingFees fails', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        fetchCurrencies: vi.fn(async () => ({
          SOL: {
            code: 'SOL',
            active: true,
            deposit: true,
            withdraw: true,
            fee: 0.01,
            limits: { withdraw: { min: 0.02 } },
          },
        })),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('permission denied');
        }),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('okx');
    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.networks[0]?.network).toBe('SOL');
  });

  it('reads exchange credentials from env', () => {
    const creds = readExchangeCredentials('kucoin', {
      KUCOIN_API_KEY: ' k1 ',
      KUCOIN_API_SECRET: ' s1 ',
      KUCOIN_PASSPHRASE: ' p1 ',
    });
    expect(creds).toEqual({ apiKey: 'k1', secret: 's1', password: 'p1' });
  });
});

describe('ConservativeFallbackTable', () => {
  it('builds default conservative snapshots with estimated: true', () => {
    const table = new ConservativeFallbackTable();
    const snapshots = table.buildFallbackSnapshots('bybit', 1_700_000_000_000);

    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.every((s) => s.estimated === true)).toBe(true);
    const usdt = snapshots.find((s) => s.coin === 'USDT');
    expect(usdt?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    const erc20 = usdt?.networks.find((n) => n.network === 'ERC20');
    expect(erc20?.withdrawFee).toBe(DEFAULT_WITHDRAWAL_USD);
  });
});
