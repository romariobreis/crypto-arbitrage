import { describe, expect, it, vi } from 'vitest';
import { type Clock, type Logger } from '@arb/domain';
import { type MetadataCachePort } from '../domain/ports/metadata-repository.port.js';
import {
  AWESOME_API_USD_BRL_URL,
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
  it('fetches USDT/BRL from Binance primary and caches it', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      void url;
      return makeResponse(true, 200, { symbol: 'USDTBRL', price: '5.82' });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(BINANCE_USDT_BRL_TICKER_URL);
    expect(quote).toEqual({
      pair: 'USDT-BRL',
      rate: 5.82,
      source: 'binance',
      updatedAtMs: 1_700_000_000_000,
    });
    expect(setFxRate).toHaveBeenCalledWith(quote);
  });

  it('falls back to AwesomeAPI USD-BRL when Binance fails', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        return makeResponse(false, 503, {});
      }
      return makeResponse(true, 200, { USDBRL: { bid: '5.7900' } });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(BINANCE_USDT_BRL_TICKER_URL);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(AWESOME_API_USD_BRL_URL);
    expect(quote).toEqual({
      pair: 'USDT-BRL',
      rate: 5.79,
      source: 'awesomeapi',
      updatedAtMs: 1_700_000_000_000,
    });
    expect(setFxRate).toHaveBeenCalledWith(quote);
  });

  it('returns null without throwing when both FX sources fail', async () => {
    const fetchMock = vi.fn(async () => makeResponse(false, 500, {}));
    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const setFxRate = vi.fn(async () => undefined);
    const cache = { setFxRate } as unknown as MetadataCachePort;

    const useCase = new SyncFxRateUseCase(fxAdapter, cache, NOOP_LOGGER);
    const quote = await useCase.execute();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(quote).toBeNull();
    expect(setFxRate).not.toHaveBeenCalled();
  });

  it.each(['0', 'abc', '-5.8', '1e1', '5.8xyz', '0.05', '150'])(
    'rejects invalid or out-of-bounds rate %s from Binance and AwesomeAPI',
    async (badRate) => {
      const fetchMock = vi.fn(async (url: string | URL | Request) => {
        if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
          return makeResponse(true, 200, { symbol: 'USDTBRL', price: badRate });
        }
        return makeResponse(true, 200, { USDBRL: { bid: badRate } });
      });

      const fxAdapter = new AwesomeApiFxAdapter(
        FIXED_CLOCK,
        NOOP_LOGGER,
        fetchMock as unknown as HttpFetchFn,
      );
      await expect(fxAdapter.fetchUsdtBrl()).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it('rejects mismatched Binance symbol and falls back to AwesomeAPI', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        return makeResponse(true, 200, { symbol: 'BTCBRL', price: '5.82' });
      }
      return makeResponse(true, 200, { USDBRL: { bid: '5.80' } });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const quote = await fxAdapter.fetchUsdtBrl();

    expect(quote.source).toBe('awesomeapi');
    expect(quote.rate).toBe(5.8);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed AwesomeAPI payload shape (including legacy USDTBRL key)', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        return makeResponse(false, 503, {});
      }
      return makeResponse(true, 200, { USDTBRL: { bid: '5.80' } });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    await expect(fxAdapter.fetchUsdtBrl()).rejects.toThrow();
  });

  it('rejects single-step deviation greater than 15% from last good rate', async () => {
    let price = '5.80';
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        return makeResponse(true, 200, { symbol: 'USDTBRL', price });
      }
      return makeResponse(true, 200, { USDBRL: { bid: price } });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const first = await fxAdapter.fetchUsdtBrl();
    expect(first.rate).toBe(5.8);

    price = '7.00'; // > 20% jump
    await expect(fxAdapter.fetchUsdtBrl()).rejects.toThrow(/deviation exceeded 15%/);
  });

  it('passes redirect: error and handles an already-aborted parent AbortSignal', async () => {
    const controller = new AbortController();
    controller.abort();

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return makeResponse(true, 200, { symbol: 'USDTBRL', price: '5.82' });
    });

    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    await expect(fxAdapter.fetchUsdtBrl(controller.signal)).rejects.toThrow('Aborted');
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

  it('gives Binance and AwesomeAPI fallback independent AbortSignals', async () => {
    const seenSignals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      seenSignals.push(signal);
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      expect(signal.aborted).toBe(false);
      return makeResponse(true, 200, { USDBRL: { bid: '5.81' } });
    });

    const parentController = new AbortController();
    const fxAdapter = new AwesomeApiFxAdapter(
      FIXED_CLOCK,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );
    const quote = await fxAdapter.fetchUsdtBrl(parentController.signal);

    expect(quote.source).toBe('awesomeapi');
    expect(quote.rate).toBe(5.81);
    expect(seenSignals).toHaveLength(2);
    expect(seenSignals[0]).not.toBe(seenSignals[1]);
    expect(parentController.signal.aborted).toBe(false);
  });

  it('resets lastGoodRate after 3 consecutive deviation rejections or after 30 minutes', async () => {
    let nowMs = 1_700_000_000_000;
    const clock = { nowMs: () => nowMs, nowIso: () => new Date(nowMs).toISOString() };
    let price = '5.80';
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === BINANCE_USDT_BRL_TICKER_URL) {
        return makeResponse(true, 200, { symbol: 'USDTBRL', price });
      }
      return makeResponse(false, 503, {});
    });

    const adapter = new AwesomeApiFxAdapter(
      clock,
      NOOP_LOGGER,
      fetchMock as unknown as HttpFetchFn,
    );

    expect((await adapter.fetchUsdtBrl()).rate).toBe(5.8);

    // Jump >15%: first attempt rejects (count 1)
    price = '7.00';
    await expect(adapter.fetchUsdtBrl()).rejects.toThrow(/AwesomeAPI HTTP 503/);

    // Advance 31 minutes -> lastGoodRate expires and accepts new rate immediately
    nowMs += 31 * 60_000;
    expect((await adapter.fetchUsdtBrl()).rate).toBe(7.0);

    // Jump >15% again within 30 min -> 3rd consecutive rejection resets and accepts
    price = '9.00';
    await expect(adapter.fetchUsdtBrl()).rejects.toThrow(/AwesomeAPI HTTP 503/);
    await expect(adapter.fetchUsdtBrl()).rejects.toThrow(/AwesomeAPI HTTP 503/);
    expect((await adapter.fetchUsdtBrl()).rate).toBe(9.0);
  });
});
