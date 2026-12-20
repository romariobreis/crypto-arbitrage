import { fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import { type Clock, type Logger } from '@arb/domain';
import { type FxRateQuote, type FxRateSourcePort } from '../../domain/ports/fx-rate-source.port.js';

export const AWESOME_API_USD_BRL_URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
/** @deprecated Use AWESOME_API_USD_BRL_URL instead. */
export const AWESOME_API_USDT_BRL_URL = AWESOME_API_USD_BRL_URL;
export const BINANCE_USDT_BRL_TICKER_URL =
  'https://api.binance.com/api/v3/ticker/price?symbol=USDTBRL';
export const FX_REQUEST_TIMEOUT_MS = 5_000;

const FX_RATE_MIN = 0.1;
const FX_RATE_MAX = 100;
const FX_MAX_STEP_DEVIATION = 0.15;
const STRICT_POSITIVE_DECIMAL_REGEX = /^\d+(\.\d+)?$/;

const AwesomeApiQuoteSchema = z.object({
  bid: z.string(),
});

const AwesomeApiResponseSchema = z.object({
  USDBRL: AwesomeApiQuoteSchema,
});

const BinanceTickerResponseSchema = z.object({
  symbol: z.literal('USDTBRL'),
  price: z.string(),
});

export type HttpFetchFn = typeof undiciFetch;

const FX_LAST_GOOD_MAX_AGE_MS = 30 * 60_000;
const FX_MAX_CONSECUTIVE_DEVIATION_REJECTIONS = 3;

export class AwesomeApiFxAdapter implements FxRateSourcePort {
  private lastGoodRate: number | null = null;
  private lastGoodRateAtMs = 0;
  private consecutiveDeviationRejections = 0;

  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly fetchFn: HttpFetchFn = undiciFetch,
  ) {}

  async fetchUsdtBrl(signal?: AbortSignal): Promise<FxRateQuote> {
    try {
      const rate = await this.fetchFromBinance(signal);
      this.recordGoodRate(rate);
      return {
        pair: 'USDT-BRL',
        rate,
        source: 'binance',
        updatedAtMs: this.clock.nowMs(),
      };
    } catch (primaryError: unknown) {
      const primaryMsg =
        primaryError instanceof Error ? primaryError.message : String(primaryError);
      this.logger.warn('Binance USDTBRL ticker failed; falling back to AwesomeAPI USD/BRL', {
        reason: primaryMsg,
      });

      const rate = await this.fetchFromAwesomeApi(signal);
      this.recordGoodRate(rate);
      return {
        pair: 'USDT-BRL',
        rate,
        source: 'awesomeapi',
        updatedAtMs: this.clock.nowMs(),
      };
    }
  }

  private recordGoodRate(rate: number): void {
    this.lastGoodRate = rate;
    this.lastGoodRateAtMs = this.clock.nowMs();
    this.consecutiveDeviationRejections = 0;
  }

  private createRequestSignal(parentSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(FX_REQUEST_TIMEOUT_MS);
    return parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;
  }

  private parseAndValidateRate(raw: string, sourceLabel: string): number {
    if (!STRICT_POSITIVE_DECIMAL_REGEX.test(raw)) {
      throw new Error(`Invalid ${sourceLabel} rate: ${raw}`);
    }
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate < FX_RATE_MIN || rate > FX_RATE_MAX) {
      throw new Error(`Out-of-bounds ${sourceLabel} rate: ${raw}`);
    }
    if (this.lastGoodRate !== null) {
      const isExpired = this.clock.nowMs() - this.lastGoodRateAtMs > FX_LAST_GOOD_MAX_AGE_MS;
      if (isExpired) {
        this.lastGoodRate = null;
        this.consecutiveDeviationRejections = 0;
      } else {
        const deviation = Math.abs(rate - this.lastGoodRate) / this.lastGoodRate;
        if (deviation > FX_MAX_STEP_DEVIATION) {
          this.consecutiveDeviationRejections += 1;
          this.logger.warn('FX rate deviation guard tripped', {
            source: sourceLabel,
            candidate: rate,
            lastGoodRate: this.lastGoodRate,
            consecutiveRejections: this.consecutiveDeviationRejections,
          });
          if (this.consecutiveDeviationRejections >= FX_MAX_CONSECUTIVE_DEVIATION_REJECTIONS) {
            this.lastGoodRate = null;
            this.consecutiveDeviationRejections = 0;
            return rate;
          }
          throw new Error(
            `${sourceLabel} rate deviation exceeded ${FX_MAX_STEP_DEVIATION * 100}%: ${raw} vs ${this.lastGoodRate}`,
          );
        }
      }
    }
    return rate;
  }

  private async fetchFromAwesomeApi(signal?: AbortSignal): Promise<number> {
    const requestSignal = this.createRequestSignal(signal);
    const response = await this.fetchFn(AWESOME_API_USD_BRL_URL, {
      signal: requestSignal,
      redirect: 'error',
    });
    if (!response.ok) {
      throw new Error(`AwesomeAPI HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    const parsed = AwesomeApiResponseSchema.parse(json);
    return this.parseAndValidateRate(parsed.USDBRL.bid, 'AwesomeAPI');
  }

  private async fetchFromBinance(signal?: AbortSignal): Promise<number> {
    const requestSignal = this.createRequestSignal(signal);
    const response = await this.fetchFn(BINANCE_USDT_BRL_TICKER_URL, {
      signal: requestSignal,
      redirect: 'error',
    });
    if (!response.ok) {
      throw new Error(`Binance ticker HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    const parsed = BinanceTickerResponseSchema.parse(json);
    return this.parseAndValidateRate(parsed.price, 'Binance USDTBRL');
  }
}
