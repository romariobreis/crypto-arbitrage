import { type ExchangeMetadataSnapshot, type NetworkMetadata } from '@arb/contracts';
import { type ExchangeId } from '@arb/domain';
import { type ConservativeFallbackProviderPort } from '../../domain/ports/exchange-metadata-source.port.js';

export const DEFAULT_TAKER_RATE = 0.001;
export const DEFAULT_WITHDRAWAL_USD = 5.0;
const USD_STABLECOINS = new Set(['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD']);

interface FallbackCoinSpec {
  coin: string;
  networks: readonly {
    network: string;
    withdrawFee: number;
    minWithdraw: number;
    confirmations: number | null;
  }[];
}

export const CONSERVATIVE_COIN_TABLE: readonly FallbackCoinSpec[] = [
  {
    coin: 'BTC',
    networks: [{ network: 'BTC', withdrawFee: 0.0001, minWithdraw: 0.0002, confirmations: 2 }],
  },
  {
    coin: 'ETH',
    networks: [
      { network: 'ERC20', withdrawFee: 0.002, minWithdraw: 0.004, confirmations: 12 },
      { network: 'ARBITRUM', withdrawFee: 0.0005, minWithdraw: 0.001, confirmations: 12 },
    ],
  },
  {
    coin: 'USDT',
    networks: [
      { network: 'TRC20', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 20 },
      { network: 'BEP20', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 15 },
      {
        network: 'ERC20',
        withdrawFee: DEFAULT_WITHDRAWAL_USD,
        minWithdraw: 10.0,
        confirmations: 12,
      },
      { network: 'SOL', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 32 },
      { network: 'POLYGON', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 64 },
      { network: 'ARBITRUM', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 12 },
    ],
  },
  {
    coin: 'USDC',
    networks: [
      {
        network: 'ERC20',
        withdrawFee: DEFAULT_WITHDRAWAL_USD,
        minWithdraw: 10.0,
        confirmations: 12,
      },
      { network: 'SOL', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 32 },
      { network: 'BASE', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 12 },
      { network: 'ARBITRUM', withdrawFee: 1.0, minWithdraw: 10.0, confirmations: 12 },
    ],
  },
  {
    coin: 'SOL',
    networks: [{ network: 'SOL', withdrawFee: 0.03, minWithdraw: 0.05, confirmations: 32 }],
  },
  {
    coin: 'BNB',
    networks: [{ network: 'BEP20', withdrawFee: 0.008, minWithdraw: 0.01, confirmations: 15 }],
  },
  {
    coin: 'XRP',
    networks: [{ network: 'XRP', withdrawFee: 2.0, minWithdraw: 5.0, confirmations: 1 }],
  },
  {
    coin: 'ADA',
    networks: [{ network: 'ADA', withdrawFee: 5.0, minWithdraw: 10.0, confirmations: 15 }],
  },
  {
    coin: 'DOGE',
    networks: [{ network: 'DOGE', withdrawFee: 20.0, minWithdraw: 40.0, confirmations: 6 }],
  },
  {
    coin: 'AVAX',
    networks: [{ network: 'AVAXC', withdrawFee: 0.15, minWithdraw: 0.2, confirmations: 12 }],
  },
  {
    coin: 'LTC',
    networks: [{ network: 'LTC', withdrawFee: 0.05, minWithdraw: 0.1, confirmations: 6 }],
  },
  {
    coin: 'TON',
    networks: [{ network: 'TON', withdrawFee: 1.0, minWithdraw: 2.0, confirmations: 1 }],
  },
];

export class ConservativeFallbackTable implements ConservativeFallbackProviderPort {
  constructor(
    private readonly defaultTakerRate: number = DEFAULT_TAKER_RATE,
    private readonly defaultWithdrawalUsd: number = DEFAULT_WITHDRAWAL_USD,
  ) {}

  buildFallbackSnapshots(
    exchange: ExchangeId,
    updatedAtMs: number,
    previousSnapshots?: readonly ExchangeMetadataSnapshot[],
  ): ExchangeMetadataSnapshot[] {
    if (previousSnapshots && previousSnapshots.length > 0) {
      return previousSnapshots.map((snapshot) => {
        const isUsdStablecoin = USD_STABLECOINS.has(snapshot.coin.toUpperCase());
        return {
          exchange,
          coin: snapshot.coin,
          takerFeeRate: Math.max(snapshot.takerFeeRate, this.defaultTakerRate),
          estimated: true,
          networks: snapshot.networks.map((net): NetworkMetadata => ({
            ...net,
            withdrawFee:
              net.withdrawFee > 0
                ? net.withdrawFee
                : isUsdStablecoin
                  ? this.defaultWithdrawalUsd
                  : 0,
          })),
          updatedAtMs,
        };
      });
    }

    return CONSERVATIVE_COIN_TABLE.map((spec) => ({
      exchange,
      coin: spec.coin,
      takerFeeRate: this.defaultTakerRate,
      estimated: true,
      networks: spec.networks.map((net): NetworkMetadata => ({
        network: net.network,
        rawNetwork: net.network,
        depositEnabled: true,
        withdrawEnabled: true,
        withdrawFee:
          spec.coin === 'USDT' || spec.coin === 'USDC'
            ? Math.max(
                net.withdrawFee,
                net.network === 'ERC20' ? this.defaultWithdrawalUsd : net.withdrawFee,
              )
            : net.withdrawFee,
        minWithdraw: net.minWithdraw,
        confirmations: net.confirmations,
      })),
      updatedAtMs,
    }));
  }
}
