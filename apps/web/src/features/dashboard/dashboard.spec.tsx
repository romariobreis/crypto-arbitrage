import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import type { OpportunityEvent } from '@arb/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../shared/api/client.js';
import i18n from '../../shared/i18n/index.js';
import { AuthProvider } from '../auth/AuthContext.js';
import { DashboardPage } from './DashboardPage.js';
import { KpiSummaryRow } from './components/KpiSummaryRow.js';
import { OpportunitiesTable } from './components/OpportunitiesTable.js';
import { OpportunityFiltersBar } from './components/OpportunityFiltersBar.js';
import { useArbitrageStream } from './hooks/useArbitrageStream.js';

function makeOpp(overrides: Partial<OpportunityEvent> = {}): OpportunityEvent {
  return {
    id: 'ENS-USDT:okx:gateio',
    pair: 'ENS-USDT',
    buyExchange: 'okx',
    sellExchange: 'gateio',
    buyAsk: 2.877,
    sellBid: 3.0315,
    grossSpreadPct: 5.37,
    netSpreadPct: 5.16,
    netProfitUsd: 51.6,
    referenceNotionalUsd: 1000,
    liquidityBuyUsd: 633300,
    liquiditySellUsd: 1910000,
    executable: true,
    infeasibleReason: null,
    recommendedNetwork: 'ERC20',
    compatibleNetworks: ['ERC20'],
    estimatedFees: false,
    updatedAtMs: Date.now(),
    ...overrides,
  };
}

describe('Dashboard components & SSE stream hook', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    setAccessToken(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('renders KPI summary row accurately', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <KpiSummaryRow
          kpis={{
            totalOpportunities: 3,
            netProfitableCount: 2,
            bestSpread: 5.37,
            totalLiquidityUsd: 1_020_000,
            activeRoutes: 89,
            totalRoutes: 90,
          }}
          bestPair="ENS-USDT"
        />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('kpi-opportunities')).toHaveTextContent('3');
    expect(screen.getByTestId('kpi-net-profitable')).toHaveTextContent('2');
    expect(screen.getByTestId('kpi-best-spread')).toHaveTextContent('+5.37%');
    expect(screen.getByTestId('kpi-total-liquidity')).toHaveTextContent('$1.02M');
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('89 / 90');
  });

  it('filters and renders OpportunitiesTable with and without optional depth', async () => {
    const withDepth = makeOpp({
      depth: [
        {
          notional: 1000,
          vwapBuy: 2.88,
          vwapSell: 3.03,
          effectiveSpread: 5.2,
          insufficientLiquidity: false,
          filledNotionalBuy: 1000,
          filledNotionalSell: 1000,
          bookExhaustedBuy: false,
          bookExhaustedSell: false,
        },
      ],
    });
    const withoutDepth = makeOpp({
      id: 'BTC-USDT:binance:bybit',
      pair: 'BTC-USDT',
      buyExchange: 'binance',
      sellExchange: 'bybit',
      executable: false,
      infeasibleReason: 'NO_COMMON_NETWORK',
      compatibleNetworks: [],
      netProfitUsd: -15,
    });

    const onToggleFavorite = vi.fn();
    const onHideRow = vi.fn();
    const user = userEvent.setup();

    function Wrapper() {
      const [search, setSearch] = useState('');
      const [spreadMin, setSpreadMin] = useState(0);
      const [volumeMin, setVolumeMin] = useState(0);
      const [networkMatch, setNetworkMatch] = useState(false);
      const [onlyFavorites, setOnlyFavorites] = useState(false);

      const items = [withDepth, withoutDepth].filter((opp) => {
        if (search && !opp.pair.toUpperCase().includes(search.toUpperCase())) return false;
        if (spreadMin > 0 && opp.netSpreadPct < spreadMin) return false;
        if (
          volumeMin > 0 &&
          Math.min(opp.liquidityBuyUsd ?? 0, opp.liquiditySellUsd ?? 0) < volumeMin
        )
          return false;
        if (networkMatch && !opp.executable) return false;
        if (onlyFavorites && opp.pair !== 'ENS-USDT') return false;
        return true;
      });

      const handleResetAll = () => {
        setSearch('');
        setSpreadMin(0);
        setVolumeMin(0);
        setNetworkMatch(false);
        setOnlyFavorites(false);
      };

      return (
        <I18nextProvider i18n={i18n}>
          <MemoryRouter>
            <OpportunityFiltersBar
              search={search}
              onSearchChange={setSearch}
              spreadMin={spreadMin}
              onSpreadMinChange={setSpreadMin}
              volumeMin={volumeMin}
              onVolumeMinChange={setVolumeMin}
              networkMatch={networkMatch}
              onNetworkMatchChange={setNetworkMatch}
              onlyFavorites={onlyFavorites}
              onOnlyFavoritesChange={setOnlyFavorites}
              onResetAll={handleResetAll}
            />
            <OpportunitiesTable
              items={items}
              favoritePairs={['ens-usdt:okx:gateio']}
              newIds={new Set(['ENS-USDT:okx:gateio'])}
              sortBy="netSpreadPct"
              sortDir="desc"
              onSortChange={vi.fn()}
              onToggleFavorite={onToggleFavorite}
              onHideRow={onHideRow}
            />
          </MemoryRouter>
        </I18nextProvider>
      );
    }

    render(<Wrapper />);
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    expect(screen.getByTestId('opportunity-row-BTC-USDT')).toBeInTheDocument();
    expect(screen.getByText('5.2% @ $1k')).toBeInTheDocument();

    const ensFavBtn = screen.getByLabelText('Favoritar ENS-USDT (OKX → Gate.io)');
    const btcFavBtn = screen.getByLabelText('Favoritar BTC-USDT (Binance → Bybit)');
    expect(ensFavBtn).toHaveAttribute('aria-pressed', 'true');
    expect(btcFavBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(ensFavBtn);
    expect(onToggleFavorite).toHaveBeenCalledWith('ENS-USDT:okx:gateio');

    // Reset button is always mounted and disabled until a filter is active
    const resetBtn = screen.getByTestId('filter-reset-all');
    expect(resetBtn).toBeDisabled();

    // Two-way sync: preset chip updates slider, slider updates display
    await user.click(screen.getByTestId('filter-spread-preset-2'));
    const spreadSlider = screen.getByTestId('filter-spread-min');
    expect(spreadSlider).toHaveAttribute('max', '5');
    expect(spreadSlider).toHaveValue('2');
    expect(screen.getByText('2.0%')).toBeInTheDocument();
    expect(resetBtn).toBeEnabled();

    await user.click(screen.getByTestId('filter-volume-preset-25000'));
    const volumeSlider = screen.getByTestId('filter-volume-min');
    expect(volumeSlider).toHaveAttribute('max', '1000000');
    expect(volumeSlider).toHaveValue('25000');
    expect(screen.getAllByText('$25.0K')).toHaveLength(2);

    fireEvent.change(volumeSlider, { target: { value: '1000000' } });
    expect(screen.getByText('$1.00M')).toBeInTheDocument();
    fireEvent.change(volumeSlider, { target: { value: '10000' } });
    expect(screen.getByText('$10.0K')).toBeInTheDocument();

    // View detail button removed; row itself is clickable
    expect(screen.queryByLabelText('Ver detalhe')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('filter-network-match'));
    expect(screen.queryByTestId('opportunity-row-BTC-USDT')).not.toBeInTheDocument();

    await user.type(screen.getByTestId('filter-search'), 'MISSING');
    expect(screen.queryByTestId('opportunity-row-ENS-USDT')).not.toBeInTheDocument();

    // Clear search button
    await user.click(screen.getByTestId('filter-search-clear'));
    expect(screen.getByTestId('filter-search')).toHaveValue('');
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();

    // Reset all filters button
    await user.click(screen.getByTestId('filter-reset-all'));
    expect(spreadSlider).toHaveValue('0');
    expect(volumeSlider).toHaveValue('0');
    expect(screen.getByTestId('opportunity-row-BTC-USDT')).toBeInTheDocument();
  });

  it('connects SSE via fetch with Bearer header, receives snapshot & live updates, handles auth-expired and caps backoff at 16s', async () => {
    setAccessToken('live-jwt');

    const encoder = new TextEncoder();
    let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const seenAuthHeaders: string[] = [];
    const seenUrls: string[] = [];

    const makeSseStreamResponse = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            activeController = controller;
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/stream')) {
        seenUrls.push(s);
        seenAuthHeaders.push(new Headers(init?.headers).get('Authorization') ?? '');
        return makeSseStreamResponse();
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'refreshed-jwt',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() => useArbitrageStream(true));

    await waitFor(() => {
      expect(activeController).not.toBeNull();
    });
    expect(seenUrls[0]).not.toContain('token=');
    expect(seenAuthHeaders[0]).toBe('Bearer live-jwt');

    act(() => {
      activeController!.enqueue(
        encoder.encode(`event: snapshot\ndata: ${JSON.stringify([makeOpp()])}\n\n`),
      );
    });

    await waitFor(() => {
      expect(result.current.status).toBe('live');
    });
    expect(result.current.opportunities).toHaveLength(1);

    // Buffered update (300ms flush) with removedIds (M6)
    act(() => {
      activeController!.enqueue(
        encoder.encode(
          `event: update\ndata: ${JSON.stringify({
            pair: 'BTC-USDT',
            opportunities: [makeOpp({ id: 'BTC-USDT:okx:gateio', pair: 'BTC-USDT' })],
            removedIds: ['ENS-USDT:okx:gateio'],
            updatedAtMs: Date.now(),
          })}\n\n`,
        ),
      );
    });

    await waitFor(() => {
      expect(result.current.opportunities.map((o) => o.pair)).toEqual(['BTC-USDT']);
    });

    // auth-expired triggers refresh + immediate reconnect with refreshed token (M12)
    act(() => {
      activeController!.enqueue(encoder.encode('event: auth-expired\ndata: {}\n\n'));
    });

    await waitFor(() => {
      expect(seenAuthHeaders).toContain('Bearer refreshed-jwt');
    });

    unmount();
  });

  it('renders full DashboardPage with AppShell, KPIs, Matrix, Filters, and Table', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let streamAttempt = 0;

    let savedPrefs = {
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [] as string[],
      favoritePairs: [] as string[],
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/stream')) {
        streamAttempt += 1;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-dash',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        if (init?.method === 'PATCH' && typeof init.body === 'string') {
          savedPrefs = { ...savedPrefs, ...(JSON.parse(init.body) as Partial<typeof savedPrefs>) };
        }
        return new Response(JSON.stringify(savedPrefs), { status: 200 });
      }
      if (s.includes('/v1/fx/usdt-brl')) {
        return new Response(
          JSON.stringify({ rate: 5.7, source: 'awesomeapi', updatedAtMs: Date.now() }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [makeOpp()], kpis: {} }), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter>
              <DashboardPage />
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(streamController).not.toBeNull();
    });

    const oppEns = makeOpp({
      id: 'ENS-USDT:okx:gateio',
      pair: 'ENS-USDT',
      liquidityBuyUsd: 633_300,
      liquiditySellUsd: 1_910_000,
    });
    const oppLowVol = makeOpp({
      id: 'LOW-USDT:okx:gateio',
      pair: 'LOW-USDT',
      liquidityBuyUsd: 5_000,
      liquiditySellUsd: 50_000,
    });

    act(() => {
      streamController!.enqueue(
        encoder.encode(`event: snapshot\ndata: ${JSON.stringify([oppEns, oppLowVol])}\n\n`),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
      expect(screen.getByTestId('opportunity-row-LOW-USDT')).toBeInTheDocument();
    });
    expect(screen.getByTestId('fx-usdt-brl')).toHaveTextContent('R$ 5.70');

    // Exercise DashboardPage volumeMin, search, and onlyFavorites filters directly (M1, M2, M3)
    fireEvent.click(screen.getByTestId('filter-volume-preset-25000'));
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    expect(screen.queryByTestId('opportunity-row-LOW-USDT')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-reset-all'));
    expect(screen.getByTestId('opportunity-row-LOW-USDT')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('filter-search'), { target: { value: 'LOW' } });
    expect(screen.getByTestId('opportunity-row-LOW-USDT')).toBeInTheDocument();
    expect(screen.queryByTestId('opportunity-row-ENS-USDT')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-search-clear'));
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();

    // Matrix is collapsed by default; expand it before clicking cells
    const matrixToggle = screen.getByTestId('matrix-collapse-toggle');
    expect(matrixToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(matrixToggle);
    expect(matrixToggle).toHaveAttribute('aria-expanded', 'true');

    // Toggle matrix cell and clear/select all
    fireEvent.click(screen.getByTestId('matrix-cell-okx-gateio'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('89 / 90');

    fireEvent.click(screen.getByTestId('matrix-clear'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('0 / 90');

    fireEvent.click(screen.getByTestId('matrix-select-all'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('90 / 90');

    // Verify netSpreadPct sorting & aria-sort
    const spreadSortBtn = screen.getByRole('button', { name: /SPREAD LÍQ\./i });
    const spreadTh = spreadSortBtn.closest('th');
    expect(spreadTh).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(spreadSortBtn);
    expect(spreadTh).toHaveAttribute('aria-sort', 'ascending');

    // Exercise favorite, onlyFavorites filter, hide row, and restore hidden rows
    fireEvent.click(screen.getByLabelText('Favoritar ENS-USDT (OKX → Gate.io)'));
    fireEvent.click(screen.getByTestId('filter-only-favorites'));
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    expect(screen.queryByTestId('opportunity-row-LOW-USDT')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-only-favorites'));

    fireEvent.click(screen.getByLabelText('Ocultar ENS-USDT'));
    expect(screen.queryByTestId('opportunity-row-ENS-USDT')).not.toBeInTheDocument();

    const restoreBtn = screen.getByTestId('restore-hidden-rows');
    fireEvent.click(restoreBtn);
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();

    // SSE disconnected banner when stream errors
    act(() => {
      streamController!.error(new Error('stream closed'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('sse-disconnected-banner')).toBeInTheDocument();
    });
    expect(streamAttempt).toBeGreaterThanOrEqual(1);

    // Toggle theme and locale in AppShell
    fireEvent.click(screen.getByTestId('theme-toggle'));
    expect(document.documentElement.dataset.theme).toBe('light');
    fireEvent.click(screen.getByTestId('locale-toggle'));
    expect(i18n.language).toBe('en');

    // Restore pt-BR & dark for other tests
    fireEvent.click(screen.getByTestId('locale-toggle'));
    fireEvent.click(screen.getByTestId('theme-toggle'));

    // Verify filters persist in sessionStorage across navigation
    fireEvent.click(screen.getByTestId('filter-spread-preset-1'));
    expect(window.sessionStorage.getItem('arb:dashboard:filters')).toContain('"spreadMin":1');
  }, 15_000);

  it('favorites only the clicked opportunity when multiple routes share the same pair', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const patchedBodies: Array<{ favoritePairs?: string[] }> = [];

    let savedPrefs = {
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [] as string[],
      favoritePairs: ['ENS-USDT'] as string[],
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/stream')) {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-fav',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        if (init?.method === 'PATCH' && typeof init.body === 'string') {
          const patch = JSON.parse(init.body) as Partial<typeof savedPrefs>;
          patchedBodies.push(patch);
          savedPrefs = { ...savedPrefs, ...patch };
        }
        return new Response(JSON.stringify(savedPrefs), { status: 200 });
      }
      if (s.includes('/v1/fx/usdt-brl')) {
        return new Response(
          JSON.stringify({ rate: 5.7, source: 'awesomeapi', updatedAtMs: Date.now() }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [], kpis: {} }), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter>
              <DashboardPage />
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(streamController).not.toBeNull();
    });

    const ensOkxGate = makeOpp({
      id: 'ENS-USDT:okx:gateio',
      pair: 'ENS-USDT',
      buyExchange: 'okx',
      sellExchange: 'gateio',
    });
    const ensBinanceBybit = makeOpp({
      id: 'ENS-USDT:binance:bybit',
      pair: 'ENS-USDT',
      buyExchange: 'binance',
      sellExchange: 'bybit',
    });
    const btcOkxGate = makeOpp({
      id: 'BTC-USDT:okx:gateio',
      pair: 'BTC-USDT',
      buyExchange: 'okx',
      sellExchange: 'gateio',
    });

    act(() => {
      streamController!.enqueue(
        encoder.encode(
          `event: snapshot\ndata: ${JSON.stringify([ensOkxGate, ensBinanceBybit, btcOkxGate])}\n\n`,
        ),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByTestId('opportunity-row-ENS-USDT')).toHaveLength(2);
    });

    const ensRows = screen.getAllByTestId('opportunity-row-ENS-USDT');
    const okxGateRow = ensRows.find((row) => row.getAttribute('data-route') === 'okx:gateio')!;
    const binanceBybitRow = ensRows.find(
      (row) => row.getAttribute('data-route') === 'binance:bybit',
    )!;
    const okxGateFavBtn = okxGateRow.querySelector(
      'button[aria-label="Favoritar ENS-USDT (OKX → Gate.io)"]',
    ) as HTMLButtonElement;
    const binanceBybitFavBtn = binanceBybitRow.querySelector(
      'button[aria-label="Favoritar ENS-USDT (Binance → Bybit)"]',
    ) as HTMLButtonElement;

    expect(okxGateFavBtn).not.toBeNull();
    expect(binanceBybitFavBtn).not.toBeNull();

    // Legacy bare-pair entry must not select multiple opportunity rows
    expect(okxGateFavBtn).toHaveAttribute('aria-pressed', 'false');
    expect(binanceBybitFavBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(okxGateFavBtn);

    expect(okxGateFavBtn).toHaveAttribute('aria-pressed', 'true');
    expect(binanceBybitFavBtn).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => {
      expect(patchedBodies[0]).toEqual({
        favoritePairs: ['ENS-USDT:okx:gateio'],
      });
    });

    fireEvent.click(screen.getByTestId('filter-only-favorites'));
    const filteredEnsRows = screen.getAllByTestId('opportunity-row-ENS-USDT');
    expect(filteredEnsRows).toHaveLength(1);
    expect(filteredEnsRows[0]).toHaveAttribute('data-route', 'okx:gateio');
    expect(screen.queryByTestId('opportunity-row-BTC-USDT')).not.toBeInTheDocument();

    // Toggling off removes only the clicked opportunity ID (legacy bare pair already healed)
    fireEvent.click(okxGateFavBtn);
    await waitFor(() => {
      expect(patchedBodies[1]).toEqual({ favoritePairs: [] });
    });
    expect(screen.queryByTestId('opportunity-row-ENS-USDT')).not.toBeInTheDocument();
  });

  it('strips corrupted favorite entries on toggle (length boundary, invalid sell, non-string, dedupe, cap 100)', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const patchedBodies: Array<{ favoritePairs?: string[] }> = [];
    const len64Entry = `${'A'.repeat(48)}-USDT:okx:gateio`;
    const len65Entry = `${'A'.repeat(49)}-USDT:okx:gateio`;
    expect(len64Entry).toHaveLength(64);
    expect(len65Entry).toHaveLength(65);

    let savedPrefs = {
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [] as string[],
      favoritePairs: [
        'ENS-USDT:okx',
        'ENS-USDT:okx:okx',
        'ENS-USDT:unknown:binance',
        'ENS-USDT:binance:unknown',
        len65Entry,
        null as unknown as string,
        123 as unknown as string,
        {} as unknown as string,
        len64Entry,
        'BTC-USDT:okx:gateio',
        'BTC-USDT:okx:gateio',
      ] as string[],
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/stream')) {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-fav-heal',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        if (init?.method === 'PATCH' && typeof init.body === 'string') {
          const patch = JSON.parse(init.body) as Partial<typeof savedPrefs>;
          patchedBodies.push(patch);
          savedPrefs = { ...savedPrefs, ...patch };
        }
        return new Response(JSON.stringify(savedPrefs), { status: 200 });
      }
      if (s.includes('/v1/fx/usdt-brl')) {
        return new Response(
          JSON.stringify({ rate: 5.7, source: 'awesomeapi', updatedAtMs: Date.now() }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ items: [], kpis: {} }), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter>
              <DashboardPage />
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(streamController).not.toBeNull();
    });

    act(() => {
      streamController!.enqueue(
        encoder.encode(
          `event: snapshot\ndata: ${JSON.stringify([
            makeOpp({
              id: 'ENS-USDT:okx:gateio',
              pair: 'ENS-USDT',
              buyExchange: 'okx',
              sellExchange: 'gateio',
            }),
          ])}\n\n`,
        ),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('Favoritar ENS-USDT (OKX → Gate.io)'));

    await waitFor(() => {
      expect(patchedBodies[0]).toEqual({
        favoritePairs: [len64Entry, 'BTC-USDT:okx:gateio', 'ENS-USDT:okx:gateio'],
      });
    });

    unmount();

    // Verify cap of 100 entries on adding a new favorite
    const fullFavorites = Array.from({ length: 100 }, (_, i) => `TOKEN${i}-USDT:okx:gateio`);
    savedPrefs = {
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [],
      favoritePairs: fullFavorites,
    };
    patchedBodies.length = 0;
    streamController = null;

    const queryClient2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient2}>
          <AuthProvider>
            <MemoryRouter>
              <DashboardPage />
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(streamController).not.toBeNull();
    });

    act(() => {
      streamController!.enqueue(
        encoder.encode(
          `event: snapshot\ndata: ${JSON.stringify([
            makeOpp({
              id: 'ENS-USDT:okx:gateio',
              pair: 'ENS-USDT',
              buyExchange: 'okx',
              sellExchange: 'gateio',
            }),
          ])}\n\n`,
        ),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('Favoritar ENS-USDT (OKX → Gate.io)'));

    await waitFor(() => {
      expect(patchedBodies[0]?.favoritePairs).toHaveLength(100);
    });
    expect(patchedBodies[0]?.favoritePairs).not.toContain('ENS-USDT:okx:gateio');
  });

  it('caps SSE reconnect backoff at 16000ms after repeated failures', async () => {
    vi.useFakeTimers();
    setAccessToken('live-jwt');
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/stream')) {
        throw new Error('network down');
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(null, { status: 500 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const { unmount } = renderHook(() => useArbitrageStream(true));

    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(16_000);
      });
    }

    const delays = setTimeoutSpy.mock.calls
      .map((call) => call[1])
      .filter((ms): ms is number => typeof ms === 'number' && ms >= 1000);
    expect(delays.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...delays)).toBe(16_000);
    expect(delays.every((ms) => ms <= 16_000)).toBe(true);

    unmount();
    setTimeoutSpy.mockRestore();
    vi.useRealTimers();
  });
});
