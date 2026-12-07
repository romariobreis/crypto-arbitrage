import { describe, expect, it, vi } from 'vitest';
import { type Clock, type Logger } from '@arb/domain';
import { type MetadataCachePort } from '../domain/ports/metadata-repository.port.js';
import {
  AWESOME_API_USDT_BRL_URL,
  AwesomeApiFxAdapter,
  BINANCE_USDT_BRL_TICKER_URL,
  type HttpFetchFn,
} from '../infra/fx/awesomeapi-fx.adapter.js';
import { SyncFxRateUseCase } from './sync-fx-rate.use-case.js';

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

function makeResponse(ok: boolean, status: number, body: unknown): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('AwesomeApiFxAdapter & SyncFxRateUseCase', () => {
  it('fetches USDT/BRL from AwesomeAPI primary and caches it', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe(AWESOME_API_USDT_BRL_URL);
      return makeResponse(true, 200, { USDTBRL: { bid: '5.82' } });
    }) as unknown as HttpFetchFn;

    const fxAdapter = new AwesomeApiFxAdapter(FIXED_CLOCK, NOOP_LOGGER, fetchMock);
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(quote).toEqual({
      pair: 'USDT-BRL',
      rate: 5.82,
      source: 'awesomeapi',
      updatedAtMs: 1_700_000_000_000,
    });
    expect(setFxRate).toHaveBeenCalledWith(quote);
  });

  it('falls back to Binance USDTBRL ticker when AwesomeAPI fails', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === AWESOME_API_USDT_BRL_URL) {
        return makeResponse(false, 503, {});
      }
      expect(String(url)).toBe(BINANCE_USDT_BRL_TICKER_URL);
      return makeResponse(true, 200, { symbol: 'USDTBRL', price: '5.7900' });
    }) as unknown as HttpFetchFn;

    const fxAdapter = new AwesomeApiFxAdapter(FIXED_CLOCK, NOOP_LOGGER, fetchMock);
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(quote).toEqual({
      pair: 'USDT-BRL',
      rate: 5.79,
      source: 'binance',
      updatedAtMs: 1_700_000_000_000,
    });
    expect(setFxRate).toHaveBeenCalledWith(quote);
  });

  it('returns null without throwing when both FX sources fail', async () => {
    const fetchMock = vi.fn(async () => makeResponse(false, 500, {})) as unknown as HttpFetchFn;
    const fxAdapter = new AwesomeApiFxAdapter(FIXED_CLOCK, NOOP_LOGGER, fetchMock);
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(quote).toBeNull();
    expect(setFxRate).not.toHaveBeenCalled();
  });

  it('aborts and returns null on FX sync timeout', async () => {
    const slowSource = {
      fetchUsdtBrl: vi.fn(
        (signal?: AbortSignal) =>
          new Promise<never>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
    };
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(slowSource, cache, NOOP_LOGGER, {
      timeoutMs: 20,
    });
    const quote = await useCase.execute();

    expect(quote).toBeNull();
    expect(setFxRate).not.toHaveBeenCalled();
  });

  it('gives AwesomeAPI and Binance fallback independent AbortSignals', async () => {
    const seenSignals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      seenSignals.push(signal);
      if (String(url) === AWESOME_API_USDT_BRL_URL) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      expect(signal.aborted).toBe(false);
      return makeResponse(true, 200, { symbol: 'USDTBRL', price: '5.81' });
    }) as unknown as HttpFetchFn;

    const parentController = new AbortController();
    const fxAdapter = new AwesomeApiFxAdapter(FIXED_CLOCK, NOOP_LOGGER, fetchMock);
    const quote = await fxAdapter.fetchUsdtBrl(parentController.signal);

    expect(quote.source).toBe('binance');
    expect(quote.rate).toBe(5.81);
    expect(seenSignals).toHaveLength(2);
    expect(seenSignals[0]).not.toBe(seenSignals[1]);
    expect(parentController.signal.aborted).toBe(false);
  });
});
