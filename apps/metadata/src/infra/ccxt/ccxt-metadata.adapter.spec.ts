import { describe, expect, it, vi } from 'vitest';
import { type Clock, type Logger } from '@arb/domain';
import { NetworkNormalizerService } from '../../domain/services/network-normalizer.service.js';
import {
  buildCcxtClientConfig,
  CCXT_EXCHANGE_MAP,
  CcxtMetadataAdapter,
  type CcxtCurrencyEntry,
  type CcxtDepositWithdrawFeeEntry,
  defaultCcxtFactory,
  readExchangeCredentials,
  sanitizeErrorMessage,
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
    expect(usdt?.takerFeeEstimated).toBe(false);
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
        withdrawFeeEstimated: false,
      },
      {
        network: 'ERC20',
        rawNetwork: 'ETH',
        depositEnabled: true,
        withdrawEnabled: false,
        withdrawFee: 4.5,
        minWithdraw: 20,
        confirmations: 12,
        withdrawFeeEstimated: false,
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
    expect(snapshots[0]?.estimated).toBe(true);
    expect(snapshots[0]?.networks[0]?.network).toBe('SOL');
  });

  it('marks estimated: true when credentials are absent or network withdrawFee is missing', async () => {
    const adapterNoCreds = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      () => ({
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
      }),
    );

    const noCredSnapshots = await adapterNoCreds.fetchExchangeMetadata('bybit');
    expect(noCredSnapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(noCredSnapshots[0]?.estimated).toBe(true);

    const adapterMissingFee = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        fetchCurrencies: vi.fn(async () => ({
          ETH: {
            code: 'ETH',
            active: true,
            networks: {
              ETH: { id: 'ETH', network: 'ETH', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'ETH/USDT': { taker: 0.001, maker: 0.001 },
        })),
      }),
    );

    const missingFeeSnapshots = await adapterMissingFee.fetchExchangeMetadata('binance');
    expect(missingFeeSnapshots[0]?.takerFeeRate).toBe(0.001);
    expect(missingFeeSnapshots[0]?.takerFeeEstimated).toBe(false);
    expect(missingFeeSnapshots[0]?.networks[0]?.withdrawFee).toBe(0);
    expect(missingFeeSnapshots[0]?.networks[0]?.withdrawFeeEstimated).toBe(true);
    expect(missingFeeSnapshots[0]?.estimated).toBe(true);
  });

  it('reuses cached CCXT exchange client across cycles and maps exchange IDs', async () => {
    expect(CCXT_EXCHANGE_MAP.gateio).toBe('gate');
    expect(CCXT_EXCHANGE_MAP.coinbase).toBe('coinbase');

    const factory = vi.fn(() => ({
      fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      factory,
    );

    await adapter.fetchExchangeMetadata('gateio');
    await adapter.fetchExchangeMetadata('gateio');

    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('uses singular fetchTradingFee fallback when fetchTradingFees is unsupported', async () => {
    const loadMarkets = vi.fn(async () => ({}));
    const fetchTradingFees = vi.fn(async () => ({}));
    const fetchTradingFee = vi.fn(async (symbol: string) => ({
      taker: symbol === 'BTC/USDT' ? 0.0007 : 0.0009,
      maker: 0.0005,
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: false, fetchTradingFee: true },
        loadMarkets,
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
        fetchTradingFees,
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('okx');

    expect(loadMarkets).toHaveBeenCalledTimes(1);
    expect(fetchTradingFees).not.toHaveBeenCalled();
    expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
    expect(snapshots[0]?.takerFeeRate).toBe(0.0007);
    expect(snapshots[0]?.estimated).toBe(false);
  });

  it('does not mark coin estimated: true for disabled network without withdraw fee', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => ({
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
              },
              OLD: {
                id: 'OLD',
                network: 'OLD',
                active: true,
                deposit: true,
                withdraw: false,
              },
            },
          },
          ETH: {
            code: 'ETH',
            active: true,
            networks: {
              ETH: {
                id: 'ETH',
                network: 'ETH',
                active: true,
                deposit: true,
                withdraw: true,
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');
    const usdt = snapshots.find((s) => s.coin === 'USDT');
    const eth = snapshots.find((s) => s.coin === 'ETH');

    expect(usdt?.estimated).toBe(false);
    expect(eth?.estimated).toBe(true);
  });

  it('reads exchange credentials from env', () => {
    const creds = readExchangeCredentials('kucoin', {
      KUCOIN_API_KEY: ' k1 ',
      KUCOIN_API_SECRET: ' s1 ',
      KUCOIN_PASSPHRASE: ' p1 ',
    });
    expect(creds).toEqual({ apiKey: 'k1', secret: 's1', password: 'p1' });
  });

  it('retries BTC/USD when BTC/USDT fails in fetchTradingFee', async () => {
    const fetchTradingFee = vi.fn(async (symbol: string) => {
      if (symbol === 'BTC/USDT') {
        throw new Error('symbol not found');
      }
      return { taker: 0.0009, maker: 0.0004 };
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: false, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('okx');

    expect(fetchTradingFee).toHaveBeenNthCalledWith(1, 'BTC/USDT');
    expect(fetchTradingFee).toHaveBeenNthCalledWith(2, 'BTC/USD');
    expect(snapshots[0]?.takerFeeRate).toBe(0.0009);
    expect(snapshots[0]?.estimated).toBe(false);
  });

  it('keeps estimated: true and logs warning when both BTC/USDT and BTC/USD fail', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchTradingFee = vi.fn(async () => {
      throw new Error('request failed https://api.example.com/secret?token=abc');
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: false, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('okx');

    expect(fetchTradingFee).toHaveBeenCalledTimes(2);
    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.estimated).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFee failed; using default taker rate',
      expect.objectContaining({
        exchange: 'okx',
        reason: 'request failed [url]',
      }),
    );
  });

  it('falls back to static client.fees.trading.taker while keeping estimated: true', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fees: { trading: { taker: 0.0012 } },
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('fees unavailable');
        }),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots[0]?.takerFeeRate).toBe(0.0012);
    expect(snapshots[0]?.estimated).toBe(true);
  });

  it('continues with fetchCurrencies when loadMarkets rejects, skips fee calls, and evicts cached client', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchCurrencies = vi.fn(async () => ({
      USDT: {
        code: 'USDT',
        active: true,
        networks: {
          TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
        },
      },
    }));
    const fetchTradingFeesFirst = vi.fn(async () => ({
      'BTC/USDT': { taker: 0.001, maker: 0.0005 },
    }));
    const fetchTradingFeeFirst = vi.fn(async () => ({ taker: 0.0009, maker: 0.0005 }));
    const fetchDepositWithdrawFeesFirst = vi.fn(async () => ({}));
    const loadMarketsFirst = vi.fn(async () => {
      throw new Error('markets failed https://api.binance.com/api/v3/exchangeInfo?sig=xyz');
    });
    const loadMarketsSecond = vi.fn(async () => ({}));
    const clientFactory = vi
      .fn()
      .mockReturnValueOnce({
        has: { fetchTradingFees: true, fetchTradingFee: true, fetchDepositWithdrawFees: true },
        loadMarkets: loadMarketsFirst,
        fetchCurrencies,
        fetchTradingFees: fetchTradingFeesFirst,
        fetchTradingFee: fetchTradingFeeFirst,
        fetchDepositWithdrawFees: fetchDepositWithdrawFeesFirst,
      })
      .mockReturnValueOnce({
        has: { fetchTradingFees: true },
        loadMarkets: loadMarketsSecond,
        fetchCurrencies,
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.0005 },
        })),
      });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      clientFactory,
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(fetchCurrencies).toHaveBeenCalledTimes(1);
    expect(fetchTradingFeesFirst).not.toHaveBeenCalled();
    expect(fetchTradingFeeFirst).not.toHaveBeenCalled();
    expect(fetchDepositWithdrawFeesFirst).not.toHaveBeenCalled();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.coin).toBe('USDT');
    expect(warn).toHaveBeenCalledWith(
      'loadMarkets failed; continuing with fetchCurrencies',
      expect.objectContaining({
        exchange: 'binance',
        reason: 'markets failed [url]',
      }),
    );

    await adapter.fetchExchangeMetadata('binance');

    expect(clientFactory).toHaveBeenCalledTimes(2);
    expect(loadMarketsSecond).toHaveBeenCalledTimes(1);
    expect(fetchCurrencies).toHaveBeenCalledTimes(2);
  });

  it('falls back to fetchTradingFee on NotSupported and skips plural fetchTradingFees on later cycles', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchTradingFees = vi.fn(async () => {
      const err = new Error('bybit does not support fetchTradingFees for spot');
      err.name = 'NotSupported';
      throw err;
    });
    const fetchTradingFee = vi.fn(async () => ({ taker: 0.0008, maker: 0.0004 }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { BYBIT_API_KEY: 'k', BYBIT_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees,
        fetchTradingFee,
      }),
    );

    const first = await adapter.fetchExchangeMetadata('bybit');
    expect(fetchTradingFees).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
    expect(first[0]?.takerFeeRate).toBe(0.0008);
    expect(first[0]?.takerFeeEstimated).toBe(false);
    expect(first[0]?.estimated).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFees not supported; falling back to fetchTradingFee',
      expect.objectContaining({ exchange: 'bybit' }),
    );

    const second = await adapter.fetchExchangeMetadata('bybit');
    expect(fetchTradingFees).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledTimes(2);
    expect(second[0]?.takerFeeRate).toBe(0.0008);
    expect(second[0]?.takerFeeEstimated).toBe(false);
  });

  it('falls back to fetchTradingFee on non-NotSupported error and retries plural next cycle', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchTradingFees = vi
      .fn()
      .mockRejectedValueOnce(new Error('bitget does not have market symbol STRATOUSDT'))
      .mockResolvedValueOnce({ 'BTC/USDT': { taker: 0.0006, maker: 0.0002 } });
    const fetchTradingFee = vi.fn(async () => ({ taker: 0.001, maker: 0.0005 }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees,
        fetchTradingFee,
      }),
    );

    const first = await adapter.fetchExchangeMetadata('bitget');
    expect(fetchTradingFees).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
    expect(first[0]?.takerFeeRate).toBe(0.001);
    expect(first[0]?.takerFeeEstimated).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFees failed; falling back to fetchTradingFee',
      expect.objectContaining({ exchange: 'bitget' }),
    );

    const second = await adapter.fetchExchangeMetadata('bitget');
    expect(fetchTradingFees).toHaveBeenCalledTimes(2);
    expect(fetchTradingFee).toHaveBeenCalledTimes(1);
    expect(second[0]?.takerFeeRate).toBe(0.0006);
    expect(second[0]?.takerFeeEstimated).toBe(false);
  });

  it('keeps DEFAULT_TAKER_RATE and logs sanitized warning when fallback fetchTradingFee fails', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchTradingFees = vi.fn(async () => {
      throw new Error('bitget does not have market symbol STRATOUSDT');
    });
    const fetchTradingFee = vi.fn(async () => {
      throw new Error('fee failed https://api.bitget.com/fee?secret=top-secret');
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees,
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget');

    expect(fetchTradingFee).toHaveBeenCalledTimes(2);
    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.takerFeeEstimated).toBe(true);
    expect(snapshots[0]?.estimated).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFee fallback failed; using default taker rate',
      expect.objectContaining({
        exchange: 'bitget',
        reason: 'fee failed [url]',
      }),
    );
  });

  it('does not attempt fallback fetchTradingFee if signal is aborted before fallback', async () => {
    const controller = new AbortController();
    const fetchTradingFee = vi.fn(async () => ({ taker: 0.0008 }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('bitget does not have market symbol STRATOUSDT');
        }),
        fetchTradingFee,
        fetchDepositWithdrawFees: vi.fn(async () => {
          controller.abort();
          return {};
        }),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget', controller.signal);

    expect(fetchTradingFee).not.toHaveBeenCalled();
    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.takerFeeEstimated).toBe(true);
  });

  it('does not call fallback fetchTradingFee when client.has.fetchTradingFee is missing or false', async () => {
    const fetchTradingFee = vi.fn(async () => ({ taker: 0.0008 }));
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: false },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('plural failed');
        }),
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget');
    expect(fetchTradingFee).not.toHaveBeenCalled();
    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.takerFeeEstimated).toBe(true);

    const fetchTradingFeeMissing = vi.fn(async () => ({ taker: 0.0008 }));
    const adapterMissingHas = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('plural failed');
        }),
        fetchTradingFee: fetchTradingFeeMissing,
      }),
    );

    const snapshots2 = await adapterMissingHas.fetchExchangeMetadata('okx');
    expect(fetchTradingFeeMissing).not.toHaveBeenCalled();
    expect(snapshots2[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots2[0]?.takerFeeEstimated).toBe(true);
  });

  it('remembers NotSupported and skips plural fetchTradingFees on cycle 2 even when hasSingularFeeSupport is false', async () => {
    const fetchTradingFees = vi.fn(async () => {
      const err = new Error('not supported');
      err.name = 'NotSupported';
      throw err;
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BYBIT_API_KEY: 'k', BYBIT_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: false },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees,
      }),
    );

    const first = await adapter.fetchExchangeMetadata('bybit');
    expect(fetchTradingFees).toHaveBeenCalledTimes(1);
    expect(first[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(first[0]?.takerFeeEstimated).toBe(true);

    const second = await adapter.fetchExchangeMetadata('bybit');
    expect(fetchTradingFees).toHaveBeenCalledTimes(1);
    expect(second[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(second[0]?.takerFeeEstimated).toBe(true);
  });

  it('logs warning and falls back to default/static when fallback fetchTradingFee resolves with no valid taker fee', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchTradingFee = vi.fn(async () => ({ maker: 0.0005 }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true },
        fees: { trading: { taker: 0.0015 } },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('plural failed');
        }),
        fetchTradingFee,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget');

    expect(fetchTradingFee).toHaveBeenCalledTimes(2);
    expect(snapshots[0]?.takerFeeRate).toBe(0.0015);
    expect(snapshots[0]?.takerFeeEstimated).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFee fallback returned no valid taker fee; falling back',
      { exchange: 'bitget' },
    );
  });

  it('falls back to static client.fees.trading.taker when fallback fetchTradingFee rejects', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: true, fetchTradingFee: true },
        fees: { trading: { taker: 0.0013 } },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => {
          throw new Error('plural failed');
        }),
        fetchTradingFee: vi.fn(async () => {
          throw new Error('singular failed');
        }),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget');

    expect(snapshots[0]?.takerFeeRate).toBe(0.0013);
    expect(snapshots[0]?.takerFeeEstimated).toBe(true);
  });

  it('times out fallback fetchTradingFee after 8s and clears timer cleanly', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    try {
      const adapter = new CcxtMetadataAdapter(
        new NetworkNormalizerService(),
        FIXED_CLOCK,
        logger,
        { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
        () => ({
          has: { fetchTradingFees: true, fetchTradingFee: true },
          fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
          fetchTradingFees: vi.fn(async () => {
            throw new Error('plural failed');
          }),
          fetchTradingFee: vi.fn(() => new Promise<never>(() => {})),
        }),
      );

      const promise = adapter.fetchExchangeMetadata('bitget');
      await vi.advanceTimersByTimeAsync(8_000);
      const snapshots = await promise;

      expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
      expect(snapshots[0]?.takerFeeEstimated).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        'fetchTradingFee fallback failed; using default taker rate',
        expect.objectContaining({
          exchange: 'bitget',
          reason: 'fetchTradingFee timed out after 8000ms',
        }),
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not call BTC/USD after fallback fetchTradingFee(BTC/USDT) times out and later rejects', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    let rejectFirst: ((reason?: unknown) => void) | undefined;
    const fetchTradingFee = vi.fn(
      () =>
        new Promise<{ taker: number }>((_, reject) => {
          rejectFirst = reject;
        }),
    );

    try {
      const adapter = new CcxtMetadataAdapter(
        new NetworkNormalizerService(),
        FIXED_CLOCK,
        logger,
        { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
        () => ({
          has: { fetchTradingFees: true, fetchTradingFee: true },
          fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
          fetchTradingFees: vi.fn(async () => {
            throw new Error('plural failed');
          }),
          fetchTradingFee,
        }),
      );

      const promise = adapter.fetchExchangeMetadata('bitget');
      await vi.advanceTimersByTimeAsync(8_000);
      const snapshots = await promise;

      rejectFirst?.(new Error('late BTC/USDT failure'));
      await Promise.resolve();
      await Promise.resolve();

      expect(fetchTradingFee).toHaveBeenCalledTimes(1);
      expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
      expect(fetchTradingFee).not.toHaveBeenCalledWith('BTC/USD');
      expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
      expect(snapshots[0]?.takerFeeEstimated).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        'fetchTradingFee fallback failed; using default taker rate',
        expect.objectContaining({
          exchange: 'bitget',
          reason: 'fetchTradingFee timed out after 8000ms',
        }),
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('times out supportsSingular fetchTradingFee after 8s, logs warning, and returns default taker rate', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    let rejectFirst: ((reason?: unknown) => void) | undefined;
    const fetchTradingFee = vi.fn(
      () =>
        new Promise<{ taker: number }>((_, reject) => {
          rejectFirst = reject;
        }),
    );

    try {
      const adapter = new CcxtMetadataAdapter(
        new NetworkNormalizerService(),
        FIXED_CLOCK,
        logger,
        { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
        () => ({
          has: { fetchTradingFees: false, fetchTradingFee: true },
          fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
          fetchTradingFee,
        }),
      );

      const promise = adapter.fetchExchangeMetadata('okx');
      await vi.advanceTimersByTimeAsync(8_000);
      const snapshots = await promise;

      rejectFirst?.(new Error('late BTC/USDT failure'));
      await Promise.resolve();
      await Promise.resolve();

      expect(fetchTradingFee).toHaveBeenCalledTimes(1);
      expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
      expect(fetchTradingFee).not.toHaveBeenCalledWith('BTC/USD');
      expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
      expect(snapshots[0]?.takerFeeEstimated).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        'fetchTradingFee failed; using default taker rate',
        expect.objectContaining({
          exchange: 'okx',
          reason: 'fetchTradingFee timed out after 8000ms',
        }),
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears timeout timer immediately after a fast-resolving fallback fetchTradingFee', async () => {
    vi.useFakeTimers();
    try {
      const adapter = new CcxtMetadataAdapter(
        new NetworkNormalizerService(),
        FIXED_CLOCK,
        NOOP_LOGGER,
        { BITGET_API_KEY: 'k', BITGET_API_SECRET: 's', BITGET_PASSPHRASE: 'p' },
        () => ({
          has: { fetchTradingFees: true, fetchTradingFee: true },
          fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
          fetchTradingFees: vi.fn(async () => {
            throw new Error('plural failed');
          }),
          fetchTradingFee: vi.fn(async () => ({ taker: 0.0008 })),
        }),
      );

      const snapshots = await adapter.fetchExchangeMetadata('bitget');

      expect(snapshots[0]?.takerFeeRate).toBe(0.0008);
      expect(snapshots[0]?.takerFeeEstimated).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not evict a newer cached client or another exchange when a stale loadMarkets rejects', async () => {
    let rejectClient1Markets: ((reason?: unknown) => void) | undefined;
    const client1 = {
      loadMarkets: vi.fn(
        () =>
          new Promise<unknown>((_, reject) => {
            rejectClient1Markets = reject;
          }),
      ),
      fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
    };
    const client2 = {
      loadMarkets: vi.fn(async () => ({})),
      fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
    };
    const otherClient = {
      loadMarkets: vi.fn(async () => ({})),
      fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
    };

    const clientFactory = vi.fn((exchange: string) => {
      if (exchange === 'okx') {
        return otherClient;
      }
      return clientFactory.mock.calls.filter(([ex]) => ex === 'binance').length === 1
        ? client1
        : client2;
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      clientFactory,
    );

    const staleCall = adapter.fetchExchangeMetadata('binance');
    await adapter.fetchExchangeMetadata('okx');

    // Simulate a newer client replacing client1 in cache before client1.loadMarkets rejects.
    const cache = (adapter as unknown as { clientCache: Map<string, unknown> }).clientCache;
    cache.set('binance', client2);

    rejectClient1Markets?.(new Error('stale loadMarkets failure'));
    await staleCall;

    expect(cache.get('binance')).toBe(client2);
    expect(cache.get('okx')).toBe(otherClient);
  });

  it('skips BTC/USD in fetchSingleTradingFee when signal aborts mid-loop', async () => {
    const controller = new AbortController();
    const fetchTradingFee = vi.fn(async (symbol: string) => {
      if (symbol === 'BTC/USDT') {
        controller.abort();
        throw new Error('symbol not found');
      }
      return { taker: 0.0007 };
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { OKX_API_KEY: 'k', OKX_API_SECRET: 's', OKX_PASSPHRASE: 'p' },
      () => ({
        has: { fetchTradingFees: false, fetchTradingFee: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFee,
      }),
    );

    await expect(adapter.fetchExchangeMetadata('okx', controller.signal)).rejects.toThrow(
      'Aborted after fetchCurrencies for okx',
    );
    expect(fetchTradingFee).toHaveBeenCalledTimes(1);
    expect(fetchTradingFee).toHaveBeenCalledWith('BTC/USDT');
    expect(fetchTradingFee).not.toHaveBeenCalledWith('BTC/USD');
  });

  it('throws cleanly when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchCurrencies = vi.fn(async () => BINANCE_FIXTURE);

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      () => ({ fetchCurrencies }),
    );

    await expect(adapter.fetchExchangeMetadata('binance', controller.signal)).rejects.toThrow(
      'Aborted before fetching binance',
    );
    expect(fetchCurrencies).not.toHaveBeenCalled();
  });

  it('does not taint estimated when net.active is false and withdraw fee is missing', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => ({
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
              },
              LEGACY: {
                id: 'LEGACY',
                network: 'LEGACY',
                active: false,
                deposit: true,
                withdraw: true,
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots[0]?.estimated).toBe(false);
  });

  it('does not mark single-network currency estimated when withdraw is false and fee is missing', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => ({
          SOL: {
            code: 'SOL',
            active: true,
            deposit: true,
            withdraw: false,
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'SOL/USDT': { taker: 0.001, maker: 0.001 },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots[0]?.coin).toBe('SOL');
    expect(snapshots[0]?.networks[0]?.withdrawEnabled).toBe(false);
    expect(snapshots[0]?.estimated).toBe(false);
  });

  it('fetches and merges per-network withdraw fees via fetchDepositWithdrawFees when fetchCurrencies omits them', async () => {
    const fetchDepositWithdrawFees = vi.fn(async () => ({
      USDT: {
        withdraw: { fee: 5 },
        networks: {
          TRX: { withdraw: { fee: 1.2, percentage: false } },
          ERC20: { withdraw: { fee: 3.5, percentage: false } },
        },
      },
      SOL: {
        withdraw: { fee: 0.015 },
      },
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'gate-k', GATEIO_API_SECRET: 'gate-s' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
              ETH: { id: 'ETH', network: 'ETH', active: true, deposit: true, withdraw: true },
            },
          },
          SOL: {
            code: 'SOL',
            active: true,
            deposit: true,
            withdraw: true,
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.002, maker: 0.002 },
        })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(fetchDepositWithdrawFees).toHaveBeenCalledTimes(1);
    const usdt = snapshots.find((s) => s.coin === 'USDT');
    const sol = snapshots.find((s) => s.coin === 'SOL');
    expect(usdt?.estimated).toBe(false);
    expect(usdt?.networks.find((n) => n.network === 'TRC20')?.withdrawFee).toBe(1.2);
    expect(usdt?.networks.find((n) => n.network === 'ERC20')?.withdrawFee).toBe(3.5);
    expect(sol?.estimated).toBe(false);
    expect(sol?.networks[0]?.withdrawFee).toBe(0.015);
  });

  it('skips fetchDepositWithdrawFees when fetchCurrencies already provides all withdraw fees', async () => {
    const fetchDepositWithdrawFees = vi.fn(async () => ({}));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BITGET_API_KEY: 'bg-k', BITGET_API_SECRET: 'bg-s', BITGET_PASSPHRASE: 'bg-p' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('bitget');

    expect(fetchDepositWithdrawFees).not.toHaveBeenCalled();
    expect(snapshots[0]?.estimated).toBe(false);
    expect(snapshots[0]?.networks[0]?.withdrawFee).toBe(1);
  });

  it('logs a sanitized warning and falls back to estimated: true when fetchDepositWithdrawFees fails', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };
    const fetchDepositWithdrawFees = vi.fn(async () => {
      throw new Error('dw fee error https://api.gateio.ws/api/v4/wallet/withdraw_status?k=secret');
    });

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { GATEIO_API_KEY: 'gate-k', GATEIO_API_SECRET: 'gate-s' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.002, maker: 0.002 },
        })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(fetchDepositWithdrawFees).toHaveBeenCalledTimes(1);
    expect(snapshots[0]?.estimated).toBe(true);
    expect(snapshots[0]?.networks[0]?.withdrawFee).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      'fetchDepositWithdrawFees failed; keeping currency withdraw fees',
      expect.objectContaining({
        exchange: 'gateio',
        reason: 'dw fee error [url]',
      }),
    );
  });

  it('logs a warning when fetchTradingFees returns no valid taker fee', async () => {
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { GATEIO_API_KEY: 'gate-k', GATEIO_API_SECRET: 'gate-s' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => BINANCE_FIXTURE),
        fetchTradingFees: vi.fn(async () => ({})),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(snapshots[0]?.takerFeeRate).toBe(DEFAULT_TAKER_RATE);
    expect(snapshots[0]?.estimated).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'fetchTradingFees returned no valid taker fee; falling back',
      { exchange: 'gateio' },
    );
  });

  it('applies withdraw fee precedence: net.fee > dwEntry.networks > dwEntry.withdraw > currency.fee', async () => {
    const fetchDepositWithdrawFees = vi.fn(async () => ({
      USDT: {
        withdraw: { fee: 9 },
        networks: {
          TRX: { withdraw: { fee: 2 } },
          ETH: { withdraw: { fee: 4 } },
        },
      },
      SOL: {
        withdraw: { fee: 0.5 },
        networks: {},
      },
      AVAX: {
        withdraw: { fee: -1 },
      },
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'gate-k', GATEIO_API_SECRET: 'gate-s' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            fee: 15,
            networks: {
              TRX: {
                id: 'TRX',
                network: 'TRX',
                active: true,
                deposit: true,
                withdraw: true,
                fee: 1,
              },
              ETH: {
                id: 'ETH',
                network: 'ETH',
                active: true,
                deposit: true,
                withdraw: true,
              },
            },
          },
          SOL: {
            code: 'SOL',
            active: true,
            fee: 2,
            networks: {
              SOL: {
                id: 'SOL',
                network: 'SOL',
                active: true,
                deposit: true,
                withdraw: true,
              },
            },
          },
          AVAX: {
            code: 'AVAX',
            active: true,
            fee: 0.25,
            networks: {
              AVAX: {
                id: 'AVAX',
                network: 'AVAX',
                active: true,
                deposit: true,
                withdraw: true,
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(fetchDepositWithdrawFees).toHaveBeenCalledTimes(1);
    const usdt = snapshots.find((s) => s.coin === 'USDT');
    const sol = snapshots.find((s) => s.coin === 'SOL');
    const avax = snapshots.find((s) => s.coin === 'AVAX');
    expect(usdt?.networks.find((n) => n.network === 'TRC20')?.withdrawFee).toBe(1);
    expect(usdt?.networks.find((n) => n.network === 'ERC20')?.withdrawFee).toBe(4);
    expect(sol?.networks[0]?.withdrawFee).toBe(0.5);
    expect(avax?.networks[0]?.withdrawFee).toBe(0.25);
  });

  it('handles isValidFee edge cases (0 valid, -1/NaN/Infinity invalid)', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: false },
        fetchCurrencies: vi.fn(async () => ({
          ZERO: {
            code: 'ZERO',
            active: true,
            networks: {
              ZERO: {
                id: 'ZERO',
                network: 'ZERO',
                active: true,
                deposit: true,
                withdraw: true,
                fee: 0,
              },
            },
          },
          NEG: {
            code: 'NEG',
            active: true,
            networks: {
              NEG: {
                id: 'NEG',
                network: 'NEG',
                active: true,
                deposit: true,
                withdraw: true,
                fee: -1,
              },
            },
          },
          NANCOIN: {
            code: 'NANCOIN',
            active: true,
            networks: {
              NANCOIN: {
                id: 'NANCOIN',
                network: 'NANCOIN',
                active: true,
                deposit: true,
                withdraw: true,
                fee: Number.NaN,
              },
            },
          },
          INFCOIN: {
            code: 'INFCOIN',
            active: true,
            networks: {
              INFCOIN: {
                id: 'INFCOIN',
                network: 'INFCOIN',
                active: true,
                deposit: true,
                withdraw: true,
                fee: Number.POSITIVE_INFINITY,
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots.find((s) => s.coin === 'ZERO')?.estimated).toBe(false);
    expect(snapshots.find((s) => s.coin === 'ZERO')?.networks[0]?.withdrawFee).toBe(0);
    expect(snapshots.find((s) => s.coin === 'NEG')?.estimated).toBe(true);
    expect(snapshots.find((s) => s.coin === 'NEG')?.networks[0]?.withdrawFee).toBe(0);
    expect(snapshots.find((s) => s.coin === 'NANCOIN')?.estimated).toBe(true);
    expect(snapshots.find((s) => s.coin === 'INFCOIN')?.estimated).toBe(true);
  });

  it('ignores percentage: true withdraw fee entries in dwEntry.networks', async () => {
    const fetchDepositWithdrawFees = vi.fn(async () => ({
      USDT: {
        withdraw: { fee: 7, percentage: false },
        networks: {
          TRX: { withdraw: { fee: 0.1, percentage: true } },
        },
      },
      ETH: {
        networks: {
          ETH: { withdraw: { fee: 0.5, percentage: true } },
        },
      },
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'gate-k', GATEIO_API_SECRET: 'gate-s' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
            },
          },
          ETH: {
            code: 'ETH',
            active: true,
            networks: {
              ETH: { id: 'ETH', network: 'ETH', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({
          'BTC/USDT': { taker: 0.001, maker: 0.001 },
        })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(snapshots.find((s) => s.coin === 'USDT')?.networks[0]?.withdrawFee).toBe(7);
    expect(snapshots.find((s) => s.coin === 'USDT')?.estimated).toBe(false);
    expect(snapshots.find((s) => s.coin === 'ETH')?.networks[0]?.withdrawFee).toBe(0);
    expect(snapshots.find((s) => s.coin === 'ETH')?.estimated).toBe(true);
  });

  it('skips fetchDepositWithdrawFees when has.fetchDepositWithdrawFees is emulated, false, credentials missing, or only disabled networks lack fees', async () => {
    const missingFeeCurrencies: Record<string, CcxtCurrencyEntry> = {
      USDT: {
        code: 'USDT',
        active: true,
        networks: {
          TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
        },
      },
    };

    const emulatedFn = vi.fn(async () => ({}));
    const emulatedAdapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'k', GATEIO_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: 'emulated' },
        fetchCurrencies: vi.fn(async () => missingFeeCurrencies),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
        fetchDepositWithdrawFees: emulatedFn,
      }),
    );
    await emulatedAdapter.fetchExchangeMetadata('gateio');
    expect(emulatedFn).not.toHaveBeenCalled();

    const falseFlagFn = vi.fn(async () => ({}));
    const falseFlagAdapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'k', GATEIO_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: false },
        fetchCurrencies: vi.fn(async () => missingFeeCurrencies),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
        fetchDepositWithdrawFees: falseFlagFn,
      }),
    );
    await falseFlagAdapter.fetchExchangeMetadata('gateio');
    expect(falseFlagFn).not.toHaveBeenCalled();

    const noCredsFn = vi.fn(async () => ({}));
    const noCredsAdapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      () => ({
        has: { fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => missingFeeCurrencies),
        fetchDepositWithdrawFees: noCredsFn,
      }),
    );
    await noCredsAdapter.fetchExchangeMetadata('gateio');
    expect(noCredsFn).not.toHaveBeenCalled();

    const disabledOnlyFn = vi.fn(async () => ({}));
    const disabledOnlyAdapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'k', GATEIO_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: false },
              OLD: { id: 'OLD', network: 'OLD', active: false, deposit: true, withdraw: true },
            },
          },
          SOL: {
            code: 'SOL',
            active: true,
            deposit: true,
            withdraw: false,
          },
        })),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
        fetchDepositWithdrawFees: disabledOnlyFn,
      }),
    );
    await disabledOnlyAdapter.fetchExchangeMetadata('gateio');
    expect(disabledOnlyFn).not.toHaveBeenCalled();
  });

  it('still calls fetchDepositWithdrawFees when currency.fee is present but a network lacks net.fee', async () => {
    const fetchDepositWithdrawFees = vi.fn(async () => ({
      USDT: {
        networks: {
          TRX: { withdraw: { fee: 1.5, percentage: false } },
        },
      },
    }));

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { GATEIO_API_KEY: 'k', GATEIO_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            fee: 10,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
        fetchDepositWithdrawFees,
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('gateio');

    expect(fetchDepositWithdrawFees).toHaveBeenCalledTimes(1);
    expect(snapshots[0]?.networks[0]?.withdrawFee).toBe(1.5);
  });

  it('aborts after loadMarkets when AbortSignal fires during loadMarkets', async () => {
    const controller = new AbortController();
    const fetchCurrencies = vi.fn(async () => BINANCE_FIXTURE);

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      () => ({
        loadMarkets: vi.fn(async () => {
          controller.abort();
        }),
        fetchCurrencies,
      }),
    );

    await expect(adapter.fetchExchangeMetadata('binance', controller.signal)).rejects.toThrow(
      'Aborted after loadMarkets for binance',
    );
    expect(fetchCurrencies).not.toHaveBeenCalled();
  });

  it('times out fetchDepositWithdrawFees after 8s and falls back gracefully', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const logger: Logger = { ...NOOP_LOGGER, warn };

    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      logger,
      { GATEIO_API_KEY: 'k', GATEIO_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true, fetchDepositWithdrawFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              TRX: { id: 'TRX', network: 'TRX', active: true, deposit: true, withdraw: true },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
        fetchDepositWithdrawFees: vi.fn(
          () => new Promise<Record<string, CcxtDepositWithdrawFeeEntry>>(() => {}),
        ),
      }),
    );

    try {
      const promise = adapter.fetchExchangeMetadata('gateio');
      await vi.advanceTimersByTimeAsync(8_000);
      const snapshots = await promise;

      expect(snapshots[0]?.estimated).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        'fetchDepositWithdrawFees failed; keeping currency withdraw fees',
        expect.objectContaining({
          exchange: 'gateio',
          reason: 'fetchDepositWithdrawFees timed out after 8000ms',
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('redacts urls, sensitive key-value pairs, Authorization Bearer tokens, and literal secrets', () => {
    const sanitized = sanitizeErrorMessage(
      new Error('GET https://api.example.com/v1?x=1 apiKey=myKey123 Authorization: Bearer tok987'),
      ['super-secret-val', undefined, ''],
    );

    expect(sanitized).toBe('GET [url] apiKey=[REDACTED] Authorization: [REDACTED]');
    expect(sanitized).not.toContain('myKey123');
    expect(sanitized).not.toContain('tok987');

    const withSecretAndCause = sanitizeErrorMessage(
      new Error('fetch error with super-secret-val', {
        cause: new Error('downstream ETIMEDOUT'),
      }),
      ['super-secret-val', undefined, ''],
    );

    expect(withSecretAndCause).toBe('fetch error with [redacted] | cause: downstream ETIMEDOUT');
    expect(withSecretAndCause).not.toContain('super-secret-val');
  });

  it('sets takerFeeEstimated: true when trading fee fetch is unavailable', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {},
      () => ({
        fetchCurrencies: vi.fn(async () => ({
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
              },
            },
          },
        })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots[0]?.takerFeeEstimated).toBe(true);
    expect(snapshots[0]?.networks[0]?.withdrawFeeEstimated).toBe(false);
    expect(snapshots[0]?.estimated).toBe(true);
  });

  it('sets withdrawFeeEstimated: false for withdraw-disabled network without fee', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => ({
          USDT: {
            code: 'USDT',
            active: true,
            networks: {
              OLD: {
                id: 'OLD',
                network: 'OLD',
                active: true,
                deposit: true,
                withdraw: false,
              },
            },
          },
        })),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');

    expect(snapshots[0]?.takerFeeEstimated).toBe(false);
    expect(snapshots[0]?.networks[0]?.withdrawFeeEstimated).toBe(false);
    expect(snapshots[0]?.estimated).toBe(false);
  });

  it('sets withdrawFeeEstimated accurately on single-network fallback', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      { BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's' },
      () => ({
        has: { fetchTradingFees: true },
        fetchCurrencies: vi.fn(async () => ({
          SOL: {
            code: 'SOL',
            active: true,
            deposit: true,
            withdraw: true,
          },
          ADA: {
            code: 'ADA',
            active: true,
            deposit: true,
            withdraw: true,
            fee: 0.8,
          },
        })),
        fetchTradingFees: vi.fn(async () => ({ 'BTC/USDT': { taker: 0.001 } })),
      }),
    );

    const snapshots = await adapter.fetchExchangeMetadata('binance');
    const sol = snapshots.find((s) => s.coin === 'SOL');
    const ada = snapshots.find((s) => s.coin === 'ADA');

    expect(sol?.networks[0]?.withdrawFeeEstimated).toBe(true);
    expect(sol?.estimated).toBe(true);
    expect(ada?.networks[0]?.withdrawFeeEstimated).toBe(false);
    expect(ada?.estimated).toBe(false);
  });

  it('configures CCXT clients for spot markets only via buildCcxtClientConfig', () => {
    const emptyConfig = buildCcxtClientConfig({});
    expect(emptyConfig).toEqual({
      enableRateLimit: true,
      timeout: 12000,
      options: {
        defaultType: 'spot',
        fetchMarkets: { types: ['spot'] },
        adjustForTimeDifference: true,
        recvWindow: 10000,
      },
    });
    expect(emptyConfig).not.toHaveProperty('apiKey');
    expect(emptyConfig).not.toHaveProperty('secret');
    expect(emptyConfig).not.toHaveProperty('password');

    const partialConfig = buildCcxtClientConfig({ apiKey: 'only-key' });
    expect(partialConfig).not.toHaveProperty('apiKey');
    expect(partialConfig).not.toHaveProperty('secret');

    const fullConfig = buildCcxtClientConfig({ apiKey: 'k', secret: 's', password: 'p' });
    expect(fullConfig).toMatchObject({
      enableRateLimit: true,
      timeout: 12000,
      apiKey: 'k',
      secret: 's',
      password: 'p',
      options: {
        defaultType: 'spot',
        fetchMarkets: { types: ['spot'] },
        adjustForTimeDifference: true,
        recvWindow: 10000,
      },
    });
  });

  it('wires defaultCcxtFactory for supported exchanges and throws for unsupported ones', () => {
    const client = defaultCcxtFactory('binance', {}) as unknown as {
      fetchCurrencies?: unknown;
      timeout?: number;
      options?: {
        defaultType?: string;
        fetchMarkets?: { types?: string[] };
      };
    };
    expect(client).toBeDefined();
    expect(typeof client.fetchCurrencies).toBe('function');
    expect(client.options?.defaultType).toBe('spot');
    expect(client.options?.fetchMarkets?.types).toEqual(['spot']);
    expect(client.timeout).toBe(12000);

    expect(() => defaultCcxtFactory('invalid_exchange' as never, {})).toThrow(
      'Unsupported CCXT exchange',
    );
  });

  it('maps gateio to gate exchange with credentials and spot options in defaultCcxtFactory', () => {
    const client = defaultCcxtFactory('gateio', { apiKey: 'k', secret: 's' }) as unknown as {
      id?: string;
      apiKey?: string;
      secret?: string;
      timeout?: number;
      options?: {
        defaultType?: string;
        fetchMarkets?: { types?: string[] };
      };
    };

    expect(client.id).toBe('gate');
    expect(client.apiKey).toBe('k');
    expect(client.secret).toBe('s');
    expect(client.timeout).toBe(12000);
    expect(client.options?.defaultType).toBe('spot');
    expect(client.options?.fetchMarkets?.types).toEqual(['spot']);
  });

  it('sanitizes fetchCurrencies rejection without leaking URLs or secrets', async () => {
    const adapter = new CcxtMetadataAdapter(
      new NetworkNormalizerService(),
      FIXED_CLOCK,
      NOOP_LOGGER,
      {
        BINANCE_API_KEY: 'top-key-9999',
        BINANCE_API_SECRET: 'top-secret-8888',
      },
      () => ({
        fetchCurrencies: vi.fn(async () => {
          throw new Error(
            'GET https://api.binance.com/sapi/v1/capital/config/getall?signature=top-secret-8888 failed with top-key-9999',
            { cause: new Error('raw top-secret-8888') },
          );
        }),
      }),
    );

    let thrown: unknown;
    try {
      await adapter.fetchExchangeMetadata('binance');
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Error);
    const msg = (thrown as Error).message;
    expect(msg).toContain('[url]');
    expect(msg).toContain('| cause:');
    expect(msg).toContain('[redacted]');
    expect(msg).not.toContain('https://');
    expect(msg).not.toContain('top-secret-8888');
    expect(msg).not.toContain('top-key-9999');
  });

  it('redacts explicit secrets outside URLs in message and cause', () => {
    const authErr = new Error('auth error secret=my-super-secret', {
      cause: new Error('raw my-super-secret'),
    });
    const authCleaned = sanitizeErrorMessage(authErr, ['my-super-secret']);
    expect(authCleaned).not.toContain('my-super-secret');
    expect(authCleaned).toContain('[redacted]');

    const plainErr = new Error('bad key my-super-secret');
    const plainCleaned = sanitizeErrorMessage(plainErr, ['my-super-secret']);
    expect(plainCleaned).not.toContain('my-super-secret');
    expect(plainCleaned).toBe('bad key [redacted]');
  });

  it('extracts Error.cause, code, and AggregateError details and redacts secrets in sanitizeErrorMessage', () => {
    const nestedCause = Object.assign(
      new Error('connect ECONNREFUSED https://api.okx.com/v5?token=my-super-secret'),
      { code: 'ECONNREFUSED' },
    );
    const wrapped = new Error('okx GET https://api.okx.com/foo fetch failed:', {
      cause: nestedCause,
    });
    const cleaned = sanitizeErrorMessage(wrapped, ['my-super-secret']);
    expect(cleaned).toContain('[url]');
    expect(cleaned).toContain('connect ECONNREFUSED');
    expect(cleaned).not.toContain('https://');
    expect(cleaned).not.toContain('my-super-secret');

    const agg = new AggregateError(
      [Object.assign(new Error(''), { code: 'ENETUNREACH' }), new Error('socket hang up')],
      '',
    );
    const aggMsg = sanitizeErrorMessage(agg);
    expect(aggMsg).toContain('ENETUNREACH');
    expect(aggMsg).toContain('socket hang up');

    const emptyWithCause = new Error('', {
      cause: Object.assign(new Error(''), { code: 'EAI_AGAIN' }),
    });
    expect(sanitizeErrorMessage(emptyWithCause)).toContain('EAI_AGAIN');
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

  it('preserves 0 withdrawFee with estimated: true for non-stablecoins like BTC instead of applying 5.0', () => {
    const table = new ConservativeFallbackTable();
    const previous = [
      {
        exchange: 'binance' as const,
        coin: 'BTC',
        takerFeeRate: 0.0008,
        estimated: false,
        networks: [
          {
            network: 'BTC',
            rawNetwork: 'BTC',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 0.0002,
            confirmations: 2,
          },
        ],
        updatedAtMs: 1_699_999_000_000,
      },
      {
        exchange: 'binance' as const,
        coin: 'USDT',
        takerFeeRate: 0.0008,
        estimated: false,
        networks: [
          {
            network: 'ERC20',
            rawNetwork: 'ETH',
            depositEnabled: true,
            withdrawEnabled: true,
            withdrawFee: 0,
            minWithdraw: 10,
            confirmations: 12,
          },
        ],
        updatedAtMs: 1_699_999_000_000,
      },
    ];

    const fallback = table.buildFallbackSnapshots('binance', 1_700_000_000_000, previous);
    const btc = fallback.find((s) => s.coin === 'BTC');
    const usdt = fallback.find((s) => s.coin === 'USDT');

    expect(btc?.estimated).toBe(true);
    expect(btc?.networks[0]?.withdrawFee).toBe(0);
    expect(usdt?.estimated).toBe(true);
    expect(usdt?.networks[0]?.withdrawFee).toBe(DEFAULT_WITHDRAWAL_USD);
  });
});
