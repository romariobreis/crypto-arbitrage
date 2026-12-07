export type FxRateSourceName = 'awesomeapi' | 'binance';

export interface FxRateQuote {
  pair: 'USDT-BRL';
  rate: number;
  source: FxRateSourceName;
  updatedAtMs: number;
}

/**
 * Port for fetching the USDT/BRL FX rate.
 */
export interface FxRateSourcePort {
  fetchUsdtBrl(signal?: AbortSignal): Promise<FxRateQuote>;
}
