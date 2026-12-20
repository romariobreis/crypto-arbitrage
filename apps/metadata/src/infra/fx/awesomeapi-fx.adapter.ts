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

export class AwesomeApiFxAdapter implements FxRateSourcePort {
  private lastGoodRate: number | null = null;

  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly fetchFn: HttpFetchFn = undiciFetch,
  ) {}

  async fetchUsdtBrl(signal?: AbortSignal): Promise<FxRateQuote> {
    try {
      const rate = await this.fetchFromBinance(signal);
      this.lastGoodRate = rate;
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
      this.lastGoodRate = rate;
      return {
        pair: 'USDT-BRL',
        rate,
        source: 'awesomeapi',
        updatedAtMs: this.clock.nowMs(),
      };
    }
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
      const deviation = Math.abs(rate - this.lastGoodRate) / this.lastGoodRate;
      if (deviation > FX_MAX_STEP_DEVIATION) {
        throw new Error(
          `${sourceLabel} rate deviation exceeded ${FX_MAX_STEP_DEVIATION * 100}%: ${raw} vs ${this.lastGoodRate}`,
        );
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
