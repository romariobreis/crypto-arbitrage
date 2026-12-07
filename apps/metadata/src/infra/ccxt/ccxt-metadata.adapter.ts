import ccxt from 'ccxt';
import { type ExchangeMetadataSnapshot, type NetworkMetadata } from '@arb/contracts';
import { type Clock, type ExchangeId, type Logger } from '@arb/domain';
import { type ExchangeMetadataSourcePort } from '../../domain/ports/exchange-metadata-source.port.js';
import { type NetworkNormalizerService } from '../../domain/services/network-normalizer.service.js';
import { DEFAULT_TAKER_RATE } from './conservative-fallback.table.js';

export interface ExchangeApiCredentials {
  apiKey?: string;
  secret?: string;
  password?: string;
}

export interface CcxtNetworkEntry {
  id?: string;
  network?: string;
  deposit?: boolean;
  withdraw?: boolean;
  active?: boolean;
  fee?: number;
  limits?: {
    withdraw?: {
      min?: number;
    };
  };
  info?: Record<string, unknown>;
}

export interface CcxtCurrencyEntry {
  code?: string;
  active?: boolean;
  deposit?: boolean;
  withdraw?: boolean;
  fee?: number;
  limits?: {
    withdraw?: {
      min?: number;
    };
  };
  networks?: Record<string, CcxtNetworkEntry>;
}

export interface CcxtTradingFeeEntry {
  taker?: number;
  maker?: number;
}

export interface CcxtExchangeClient {
  has?: Record<string, unknown>;
  fetchCurrencies(): Promise<Record<string, CcxtCurrencyEntry>>;
  fetchTradingFees?(): Promise<Record<string, CcxtTradingFeeEntry>>;
}

export type CcxtExchangeFactory = (
  exchange: ExchangeId,
  credentials: ExchangeApiCredentials,
) => CcxtExchangeClient;

const ENV_PREFIX_BY_EXCHANGE: Record<ExchangeId, string> = {
  binance: 'BINANCE',
  okx: 'OKX',
  bybit: 'BYBIT',
  gateio: 'GATEIO',
  coinbase: 'COINBASE',
  bitget: 'BITGET',
  kraken: 'KRAKEN',
  kucoin: 'KUCOIN',
  mexc: 'MEXC',
  cryptocom: 'CRYPTOCOM',
};

export const CCXT_EXCHANGE_MAP: Record<ExchangeId, string> = {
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

const COIN_CODE_REGEX = /^[A-Z0-9]+$/;

export function readExchangeCredentials(
  exchange: ExchangeId,
  env: Record<string, string | undefined> = process.env,
): ExchangeApiCredentials {
  const prefix = ENV_PREFIX_BY_EXCHANGE[exchange];
  const apiKey = env[`${prefix}_API_KEY`]?.trim() || undefined;
  const secret = env[`${prefix}_API_SECRET`]?.trim() || undefined;
  const password = env[`${prefix}_PASSPHRASE`]?.trim() || undefined;
  return { apiKey, secret, password };
}

function defaultCcxtFactory(
  exchange: ExchangeId,
  credentials: ExchangeApiCredentials,
): CcxtExchangeClient {
  const ccxtExchangeId = CCXT_EXCHANGE_MAP[exchange];
  const ExchangeClass = (
    ccxt as unknown as Record<string, new (cfg: Record<string, unknown>) => CcxtExchangeClient>
  )[ccxtExchangeId];
  if (!ExchangeClass) {
    throw new Error(`Unsupported CCXT exchange: ${exchange} (${ccxtExchangeId})`);
  }

  const config: Record<string, unknown> = {
    enableRateLimit: true,
    timeout: 9000,
  };
  if (credentials.apiKey && credentials.secret) {
    config.apiKey = credentials.apiKey;
    config.secret = credentials.secret;
    if (credentials.password) {
      config.password = credentials.password;
    }
  }

  return new ExchangeClass(config);
}

function extractConfirmations(info: Record<string, unknown> | undefined): number | null {
  if (!info) {
    return null;
  }
  const raw =
    info.minConfirm ??
    info.confirmations ??
    info.confirms ??
    info.depositConfirm ??
    info.min_confirmations;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    return Number.parseInt(raw, 10);
  }
  return null;
}

function extractMedianTakerFee(
  fees: Record<string, CcxtTradingFeeEntry> | undefined,
): number | null {
  if (!fees) {
    return null;
  }
  const takers: number[] = [];
  for (const entry of Object.values(fees)) {
    if (typeof entry.taker === 'number' && Number.isFinite(entry.taker) && entry.taker >= 0) {
      takers.push(entry.taker);
    }
  }
  if (takers.length === 0) {
    return null;
  }
  takers.sort((a, b) => a - b);
  return takers[Math.floor(takers.length / 2)] ?? null;
}

export class CcxtMetadataAdapter implements ExchangeMetadataSourcePort {
  private readonly clientCache = new Map<ExchangeId, CcxtExchangeClient>();

  constructor(
    private readonly normalizer: NetworkNormalizerService,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly clientFactory: CcxtExchangeFactory = defaultCcxtFactory,
  ) {}

  private getOrCreateClient(
    exchange: ExchangeId,
    credentials: ExchangeApiCredentials,
  ): CcxtExchangeClient {
    const cached = this.clientCache.get(exchange);
    if (cached) {
      return cached;
    }
    const client = this.clientFactory(exchange, credentials);
    this.clientCache.set(exchange, client);
    return client;
  }

  async fetchExchangeMetadata(
    exchange: ExchangeId,
    signal?: AbortSignal,
  ): Promise<ExchangeMetadataSnapshot[]> {
    if (signal?.aborted) {
      throw new Error(`Aborted before fetching ${exchange}`);
    }

    const credentials = readExchangeCredentials(exchange, this.env);
    const hasCredentials = Boolean(credentials.apiKey && credentials.secret);
    const client = this.getOrCreateClient(exchange, credentials);

    const canFetchFees = hasCredentials && typeof client.fetchTradingFees === 'function';
    const [currenciesResult, feesResult] = await Promise.allSettled([
      client.fetchCurrencies(),
      canFetchFees && client.fetchTradingFees
        ? client.fetchTradingFees()
        : Promise.resolve(undefined),
    ]);

    if (currenciesResult.status === 'rejected') {
      throw currenciesResult.reason;
    }
    const currencies = currenciesResult.value;

    if (signal?.aborted) {
      throw new Error(`Aborted after fetchCurrencies for ${exchange}`);
    }

    let takerFeeRate = DEFAULT_TAKER_RATE;
    let takerFeeEstimated = true;
    if (canFetchFees) {
      if (feesResult.status === 'fulfilled') {
        const medianFee = extractMedianTakerFee(feesResult.value);
        if (medianFee !== null) {
          takerFeeRate = medianFee;
          takerFeeEstimated = false;
        }
      } else {
        const message =
          feesResult.reason instanceof Error
            ? feesResult.reason.message
            : String(feesResult.reason);
        this.logger.warn('fetchTradingFees failed; using default taker rate', {
          exchange,
          reason: message,
        });
      }
    }

    const updatedAtMs = this.clock.nowMs();
    const snapshots: ExchangeMetadataSnapshot[] = [];

    for (const [key, currency] of Object.entries(currencies)) {
      const coin = (currency.code ?? key).trim().toUpperCase();
      if (!COIN_CODE_REGEX.test(coin)) {
        continue;
      }

      const { networks, hasMissingWithdrawFee } = this.mapNetworks(currency);
      if (networks.length === 0) {
        continue;
      }

      snapshots.push({
        exchange,
        coin,
        takerFeeRate,
        estimated: takerFeeEstimated || hasMissingWithdrawFee,
        networks,
        updatedAtMs,
      });
    }

    return snapshots;
  }

  private mapNetworks(currency: CcxtCurrencyEntry): {
    networks: NetworkMetadata[];
    hasMissingWithdrawFee: boolean;
  } {
    const rawNetworks = currency.networks;
    if (rawNetworks && Object.keys(rawNetworks).length > 0) {
      const mapped: NetworkMetadata[] = [];
      let hasMissingWithdrawFee = false;

      for (const [netKey, net] of Object.entries(rawNetworks)) {
        const rawNetwork = (net.network ?? net.id ?? netKey).trim();
        if (!rawNetwork) {
          continue;
        }
        const active = net.active ?? currency.active ?? true;
        const depositEnabled = active && (net.deposit ?? currency.deposit ?? true);
        const withdrawEnabled = active && (net.withdraw ?? currency.withdraw ?? true);
        const hasNetFee = typeof net.fee === 'number' && Number.isFinite(net.fee) && net.fee >= 0;
        const hasCurrencyFee =
          typeof currency.fee === 'number' && Number.isFinite(currency.fee) && currency.fee >= 0;
        if (!hasNetFee && !hasCurrencyFee) {
          hasMissingWithdrawFee = true;
        }
        const withdrawFee = hasNetFee
          ? (net.fee as number)
          : hasCurrencyFee
            ? (currency.fee as number)
            : 0;
        const minWithdrawRaw = net.limits?.withdraw?.min ?? currency.limits?.withdraw?.min ?? 0;
        const minWithdraw =
          typeof minWithdrawRaw === 'number' &&
          Number.isFinite(minWithdrawRaw) &&
          minWithdrawRaw >= 0
            ? minWithdrawRaw
            : 0;

        mapped.push({
          network: this.normalizer.normalize(rawNetwork),
          rawNetwork,
          depositEnabled,
          withdrawEnabled,
          withdrawFee,
          minWithdraw,
          confirmations: extractConfirmations(net.info),
        });
      }
      return { networks: mapped, hasMissingWithdrawFee };
    }

    const fallbackCode = (currency.code ?? '').trim();
    if (!fallbackCode) {
      return { networks: [], hasMissingWithdrawFee: false };
    }

    const active = currency.active ?? true;
    const hasCurrencyFee =
      typeof currency.fee === 'number' && Number.isFinite(currency.fee) && currency.fee >= 0;

    return {
      networks: [
        {
          network: this.normalizer.normalize(fallbackCode),
          rawNetwork: fallbackCode,
          depositEnabled: active && (currency.deposit ?? true),
          withdrawEnabled: active && (currency.withdraw ?? true),
          withdrawFee: hasCurrencyFee ? (currency.fee as number) : 0,
          minWithdraw:
            typeof currency.limits?.withdraw?.min === 'number' &&
            Number.isFinite(currency.limits.withdraw.min) &&
            currency.limits.withdraw.min >= 0
              ? currency.limits.withdraw.min
              : 0,
          confirmations: null,
        },
      ],
      hasMissingWithdrawFee: !hasCurrencyFee,
    };
  }
}
