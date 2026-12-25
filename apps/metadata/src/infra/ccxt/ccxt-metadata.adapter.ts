import ccxt from 'ccxt';
import { sanitizeErrorMessage as sanitizeSharedErrorMessage } from '@arb/config';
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

export interface CcxtDepositWithdrawFeeEntry {
  withdraw?: { fee?: number; percentage?: boolean };
  networks?: Record<string, { withdraw?: { fee?: number; percentage?: boolean } }>;
}

export interface CcxtExchangeClient {
  has?: {
    fetchTradingFees?: boolean;
    fetchTradingFee?: boolean;
    fetchDepositWithdrawFees?: boolean | string;
    [key: string]: unknown;
  };
  fees?: {
    trading?: {
      taker?: number;
    };
  };
  loadMarkets?(): Promise<unknown>;
  fetchCurrencies(): Promise<Record<string, CcxtCurrencyEntry>>;
  fetchTradingFees?(): Promise<Record<string, CcxtTradingFeeEntry>>;
  fetchTradingFee?(symbol: string): Promise<CcxtTradingFeeEntry>;
  fetchDepositWithdrawFees?(): Promise<Record<string, CcxtDepositWithdrawFeeEntry>>;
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
  coinbase: 'coinbase',
  bitget: 'bitget',
  kraken: 'kraken',
  kucoin: 'kucoin',
  mexc: 'mexc',
  cryptocom: 'cryptocom',
};

const COIN_CODE_REGEX = /^[A-Z0-9]+$/;
const DEPOSIT_WITHDRAW_FEES_TIMEOUT_MS = 8_000;
const TRADING_FEE_FALLBACK_TIMEOUT_MS = 8_000;

export function sanitizeErrorMessage(
  err: unknown,
  secrets?: readonly (string | undefined)[],
): string {
  return sanitizeSharedErrorMessage(err, { secrets });
}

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

// options.fetchMarkets.types: ['spot'] restricts market loading to spot on exchanges that honor it
// (binance, okx, bybit, gate, kucoin classic, bitget classic); others like mexc, coinbase, and
// cryptocom may still ignore or override this option.
export function buildCcxtClientConfig(
  credentials: ExchangeApiCredentials,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    enableRateLimit: true,
    timeout: 12000,
    options: {
      defaultType: 'spot',
      fetchMarkets: { types: ['spot'] },
      adjustForTimeDifference: true,
      recvWindow: 10000,
    },
  };
  if (credentials.apiKey && credentials.secret) {
    config.apiKey = credentials.apiKey;
    config.secret = credentials.secret;
    if (credentials.password) {
      config.password = credentials.password;
    }
  }
  return config;
}

export function defaultCcxtFactory(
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

  return new ExchangeClass(buildCcxtClientConfig(credentials));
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

function isValidFee(fee: unknown): fee is number {
  return typeof fee === 'number' && Number.isFinite(fee) && fee >= 0;
}

function isWithdrawFeeEstimated(withdrawEnabled: boolean, hasFee: boolean): boolean {
  return withdrawEnabled && !hasFee;
}

function extractFlatWithdrawFee(entry?: {
  fee?: number;
  percentage?: boolean;
}): number | undefined {
  if (entry?.percentage === true) {
    return undefined;
  }
  return isValidFee(entry?.fee) ? entry.fee : undefined;
}

function getNetworkWithdrawFee(
  dwEntry: CcxtDepositWithdrawFeeEntry | undefined,
  keys: readonly string[],
): number | undefined {
  const dwNetworks = dwEntry?.networks;
  if (!dwNetworks) {
    return undefined;
  }
  for (const key of keys) {
    if (Object.hasOwn(dwNetworks, key)) {
      const fee = extractFlatWithdrawFee(dwNetworks[key]?.withdraw);
      if (fee !== undefined) {
        return fee;
      }
    }
  }
  return undefined;
}

function needsDepositWithdrawFees(currencies: Record<string, CcxtCurrencyEntry>): boolean {
  for (const [key, currency] of Object.entries(currencies)) {
    const coin = (currency.code ?? key).trim().toUpperCase();
    if (!COIN_CODE_REGEX.test(coin)) {
      continue;
    }
    const rawNetworks = currency.networks;
    if (rawNetworks && Object.keys(rawNetworks).length > 0) {
      for (const [netKey, net] of Object.entries(rawNetworks)) {
        const rawNetwork = (net.network ?? net.id ?? netKey).trim();
        if (!rawNetwork) {
          continue;
        }
        const active = net.active ?? currency.active ?? true;
        const withdrawEnabled = active && (net.withdraw ?? currency.withdraw ?? true);
        if (withdrawEnabled && !isValidFee(net.fee)) {
          return true;
        }
      }
      continue;
    }
    const fallbackCode = (currency.code ?? '').trim();
    if (!fallbackCode) {
      continue;
    }
    const active = currency.active ?? true;
    const withdrawEnabled = active && (currency.withdraw ?? true);
    if (withdrawEnabled && !isValidFee(currency.fee)) {
      return true;
    }
  }
  return false;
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
  private readonly unsupportedPluralFees = new Set<ExchangeId>();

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
    const secretValues = [credentials.apiKey, credentials.secret, credentials.password] as const;
    const hasCredentials = Boolean(credentials.apiKey && credentials.secret);
    const client = this.getOrCreateClient(exchange, credentials);

    let loadMarketsFailed = false;
    if (typeof client.loadMarkets === 'function') {
      try {
        await client.loadMarkets();
      } catch (error: unknown) {
        loadMarketsFailed = true;
        if (this.clientCache.get(exchange) === client) {
          this.clientCache.delete(exchange);
        }
        this.logger.warn('loadMarkets failed; continuing with fetchCurrencies', {
          exchange,
          reason: sanitizeErrorMessage(error, secretValues),
        });
      }
    }

    if (signal?.aborted) {
      throw new Error(`Aborted after loadMarkets for ${exchange}`);
    }

    const supportsPlural =
      !loadMarketsFailed &&
      hasCredentials &&
      !this.unsupportedPluralFees.has(exchange) &&
      (client.has
        ? Boolean(client.has.fetchTradingFees)
        : typeof client.fetchTradingFees === 'function') &&
      typeof client.fetchTradingFees === 'function';
    const hasSingularFeeSupport =
      !loadMarketsFailed &&
      hasCredentials &&
      Boolean(client.has?.fetchTradingFee) &&
      typeof client.fetchTradingFee === 'function';
    const supportsSingular = !supportsPlural && hasSingularFeeSupport;

    const feesPromise: Promise<
      Record<string, CcxtTradingFeeEntry> | CcxtTradingFeeEntry | undefined
    > =
      supportsPlural && client.fetchTradingFees
        ? client.fetchTradingFees()
        : supportsSingular
          ? this.fetchSingleTradingFeeWithTimeout(client, signal)
          : Promise.resolve(undefined);

    const [currenciesResult, feesResult] = await Promise.allSettled([
      client.fetchCurrencies(),
      feesPromise,
    ]);

    if (currenciesResult.status === 'rejected') {
      throw new Error(sanitizeErrorMessage(currenciesResult.reason, secretValues));
    }
    const currencies = currenciesResult.value;

    if (signal?.aborted) {
      throw new Error(`Aborted after fetchCurrencies for ${exchange}`);
    }

    let dwFeesByCoin: Record<string, CcxtDepositWithdrawFeeEntry> | undefined;
    if (
      !loadMarketsFailed &&
      hasCredentials &&
      client.has?.fetchDepositWithdrawFees === true &&
      typeof client.fetchDepositWithdrawFees === 'function' &&
      needsDepositWithdrawFees(currencies)
    ) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        dwFeesByCoin = await Promise.race([
          client.fetchDepositWithdrawFees(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    `fetchDepositWithdrawFees timed out after ${DEPOSIT_WITHDRAW_FEES_TIMEOUT_MS}ms`,
                  ),
                ),
              DEPOSIT_WITHDRAW_FEES_TIMEOUT_MS,
            );
          }),
        ]);
      } catch (error: unknown) {
        this.logger.warn('fetchDepositWithdrawFees failed; keeping currency withdraw fees', {
          exchange,
          reason: sanitizeErrorMessage(error, secretValues),
        });
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    }

    let takerFeeRate = DEFAULT_TAKER_RATE;
    let takerFeeEstimated = true;
    if (supportsPlural) {
      if (feesResult.status === 'fulfilled') {
        const medianFee = extractMedianTakerFee(
          feesResult.value as Record<string, CcxtTradingFeeEntry> | undefined,
        );
        if (medianFee !== null) {
          takerFeeRate = medianFee;
          takerFeeEstimated = false;
        } else {
          this.logger.warn('fetchTradingFees returned no valid taker fee; falling back', {
            exchange,
          });
        }
      } else {
        const isNotSupported =
          feesResult.reason instanceof Error && feesResult.reason.name === 'NotSupported';
        if (isNotSupported) {
          this.unsupportedPluralFees.add(exchange);
        }
        if (hasSingularFeeSupport && !signal?.aborted) {
          this.logger.warn(
            isNotSupported
              ? 'fetchTradingFees not supported; falling back to fetchTradingFee'
              : 'fetchTradingFees failed; falling back to fetchTradingFee',
            {
              exchange,
              reason: sanitizeErrorMessage(feesResult.reason, secretValues),
            },
          );
          try {
            const fee = await this.fetchSingleTradingFeeWithTimeout(client, signal);
            if (isValidFee(fee?.taker)) {
              takerFeeRate = fee.taker;
              takerFeeEstimated = false;
            } else {
              this.logger.warn(
                'fetchTradingFee fallback returned no valid taker fee; falling back',
                { exchange },
              );
            }
          } catch (fallbackError: unknown) {
            this.logger.warn('fetchTradingFee fallback failed; using default taker rate', {
              exchange,
              reason: sanitizeErrorMessage(fallbackError, secretValues),
            });
          }
        } else {
          this.logger.warn('fetchTradingFees failed; using default taker rate', {
            exchange,
            reason: sanitizeErrorMessage(feesResult.reason, secretValues),
          });
        }
      }
    } else if (supportsSingular) {
      if (feesResult.status === 'fulfilled') {
        const fee = feesResult.value as CcxtTradingFeeEntry | undefined;
        if (typeof fee?.taker === 'number' && Number.isFinite(fee.taker) && fee.taker >= 0) {
          takerFeeRate = fee.taker;
          takerFeeEstimated = false;
        }
      } else {
        this.logger.warn('fetchTradingFee failed; using default taker rate', {
          exchange,
          reason: sanitizeErrorMessage(feesResult.reason, secretValues),
        });
      }
    }

    if (takerFeeEstimated && hasCredentials) {
      const staticTaker = client.fees?.trading?.taker;
      if (typeof staticTaker === 'number' && Number.isFinite(staticTaker) && staticTaker >= 0) {
        takerFeeRate = staticTaker;
        takerFeeEstimated = true;
      }
    }

    const updatedAtMs = this.clock.nowMs();
    const snapshots: ExchangeMetadataSnapshot[] = [];

    for (const [key, currency] of Object.entries(currencies)) {
      const coin = (currency.code ?? key).trim().toUpperCase();
      if (!COIN_CODE_REGEX.test(coin)) {
        continue;
      }

      const { networks, hasMissingWithdrawFee } = this.mapNetworks(currency, dwFeesByCoin?.[coin]);
      if (networks.length === 0) {
        continue;
      }

      snapshots.push({
        exchange,
        coin,
        takerFeeRate,
        estimated: takerFeeEstimated || hasMissingWithdrawFee,
        takerFeeEstimated,
        networks,
        updatedAtMs,
      });
    }

    return snapshots;
  }

  private async fetchSingleTradingFeeWithTimeout(
    client: CcxtExchangeClient,
    signal?: AbortSignal,
  ): Promise<CcxtTradingFeeEntry | undefined> {
    if (signal?.aborted) {
      return undefined;
    }

    const localController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onOuterAbort: (() => void) | undefined;

    const cancellationPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        localController.abort();
        reject(new Error(`fetchTradingFee timed out after ${TRADING_FEE_FALLBACK_TIMEOUT_MS}ms`));
      }, TRADING_FEE_FALLBACK_TIMEOUT_MS);
      onOuterAbort = () => {
        localController.abort();
        reject(new Error('fetchTradingFee aborted'));
      };
      signal?.addEventListener('abort', onOuterAbort, { once: true });
    });

    try {
      return await Promise.race([
        this.fetchSingleTradingFee(client, localController.signal),
        cancellationPromise,
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (onOuterAbort) {
        signal?.removeEventListener('abort', onOuterAbort);
      }
    }
  }

  private async fetchSingleTradingFee(
    client: CcxtExchangeClient,
    signal?: AbortSignal,
  ): Promise<CcxtTradingFeeEntry | undefined> {
    const fetchTradingFee = client.fetchTradingFee;
    if (!fetchTradingFee) {
      return undefined;
    }
    let lastError: unknown;
    for (const symbol of ['BTC/USDT', 'BTC/USD'] as const) {
      if (signal?.aborted) {
        return undefined;
      }
      try {
        const fee = await fetchTradingFee.call(client, symbol);
        if (typeof fee?.taker === 'number' && Number.isFinite(fee.taker) && fee.taker >= 0) {
          return fee;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError !== undefined) {
      throw lastError;
    }
    return undefined;
  }

  private mapNetworks(
    currency: CcxtCurrencyEntry,
    dwEntry?: CcxtDepositWithdrawFeeEntry,
  ): {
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
        const normalizedNet = this.normalizer.normalize(rawNetwork);
        const active = net.active ?? currency.active ?? true;
        const depositEnabled = active && (net.deposit ?? currency.deposit ?? true);
        const withdrawEnabled = active && (net.withdraw ?? currency.withdraw ?? true);
        const resolvedFee =
          (isValidFee(net.fee) ? net.fee : undefined) ??
          getNetworkWithdrawFee(dwEntry, [netKey, rawNetwork, normalizedNet]) ??
          extractFlatWithdrawFee(dwEntry?.withdraw) ??
          (isValidFee(currency.fee) ? currency.fee : undefined);
        const hasFee = resolvedFee !== undefined;
        const withdrawFeeEstimated = isWithdrawFeeEstimated(withdrawEnabled, hasFee);
        if (withdrawFeeEstimated) {
          hasMissingWithdrawFee = true;
        }
        const withdrawFee = hasFee ? resolvedFee : 0;
        const minWithdrawRaw = net.limits?.withdraw?.min ?? currency.limits?.withdraw?.min ?? 0;
        const minWithdraw =
          typeof minWithdrawRaw === 'number' &&
          Number.isFinite(minWithdrawRaw) &&
          minWithdrawRaw >= 0
            ? minWithdrawRaw
            : 0;

        mapped.push({
          network: normalizedNet,
          rawNetwork,
          depositEnabled,
          withdrawEnabled,
          withdrawFee,
          minWithdraw,
          confirmations: extractConfirmations(net.info),
          withdrawFeeEstimated,
        });
      }
      return { networks: mapped, hasMissingWithdrawFee };
    }

    const fallbackCode = (currency.code ?? '').trim();
    if (!fallbackCode) {
      return { networks: [], hasMissingWithdrawFee: false };
    }

    const normalizedNet = this.normalizer.normalize(fallbackCode);
    const active = currency.active ?? true;
    const withdrawEnabled = active && (currency.withdraw ?? true);
    const resolvedFee =
      getNetworkWithdrawFee(dwEntry, [fallbackCode, normalizedNet]) ??
      extractFlatWithdrawFee(dwEntry?.withdraw) ??
      (isValidFee(currency.fee) ? currency.fee : undefined);
    const hasFee = resolvedFee !== undefined;
    const withdrawFeeEstimated = isWithdrawFeeEstimated(withdrawEnabled, hasFee);

    return {
      networks: [
        {
          network: normalizedNet,
          rawNetwork: fallbackCode,
          depositEnabled: active && (currency.deposit ?? true),
          withdrawEnabled,
          withdrawFee: hasFee ? resolvedFee : 0,
          minWithdraw:
            typeof currency.limits?.withdraw?.min === 'number' &&
            Number.isFinite(currency.limits.withdraw.min) &&
            currency.limits.withdraw.min >= 0
              ? currency.limits.withdraw.min
              : 0,
          confirmations: null,
          withdrawFeeEstimated,
        },
      ],
      hasMissingWithdrawFee: withdrawFeeEstimated,
    };
  }
}
