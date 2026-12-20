import { fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import { type Clock, type Logger } from '@arb/domain';
import { type FxRateQuote, type FxRateSourcePort } from '../../domain/ports/fx-rate-source.port.js';

export const AWESOME_API_USD_BRL_URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
export const AWESOME_API_USDT_BRL_URL = AWESOME_API_USD_BRL_URL;
export const BINANCE_USDT_BRL_TICKER_URL =
  'https://api.binance.com/api/v3/ticker/price?symbol=USDTBRL';
export const FX_REQUEST_TIMEOUT_MS = 5_000;

const AwesomeApiQuoteSchema = z.object({
  bid: z.string(),
});

const AwesomeApiResponseSchema = z.union([
  z.object({ USDBRL: AwesomeApiQuoteSchema }),
  z.object({ USDTBRL: AwesomeApiQuoteSchema }),
]);

const BinanceTickerResponseSchema = z.object({
  price: z.string(),
});

export type HttpFetchFn = typeof undiciFetch;

export class AwesomeApiFxAdapter implements FxRateSourcePort {
  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly fetchFn: HttpFetchFn = undiciFetch,
  ) {}

  async fetchUsdtBrl(signal?: AbortSignal): Promise<FxRateQuote> {
    try {
      const rate = await this.fetchFromBinance(signal);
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

  private async fetchFromAwesomeApi(signal?: AbortSignal): Promise<number> {
    const requestSignal = this.createRequestSignal(signal);
    const response = await this.fetchFn(AWESOME_API_USD_BRL_URL, { signal: requestSignal });
    if (!response.ok) {
      throw new Error(`AwesomeAPI HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    const parsed = AwesomeApiResponseSchema.parse(json);
    const bid = 'USDBRL' in parsed ? parsed.USDBRL.bid : parsed.USDTBRL.bid;
    const rate = Number.parseFloat(bid);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Invalid AwesomeAPI rate: ${bid}`);
    }
    return rate;
  }

  private async fetchFromBinance(signal?: AbortSignal): Promise<number> {
    const requestSignal = this.createRequestSignal(signal);
    const response = await this.fetchFn(BINANCE_USDT_BRL_TICKER_URL, { signal: requestSignal });
    if (!response.ok) {
      throw new Error(`Binance ticker HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    const parsed = BinanceTickerResponseSchema.parse(json);
    const rate = Number.parseFloat(parsed.price);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Invalid Binance USDTBRL rate: ${parsed.price}`);
    }
    return rate;
  }
}
