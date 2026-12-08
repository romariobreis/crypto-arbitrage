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
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    globalThis.EventSource = originalEventSource;
    setAccessToken(null);
    vi.restoreAllMocks();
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
              favoritePairs={['ENS-USDT']}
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

  it('connects EventSource, receives snapshot & live updates, and tracks status', async () => {
    setAccessToken('live-jwt');

    type Listener = (e: MessageEvent<string>) => void;
    const listeners = new Map<string, Listener[]>();
    const closeSpy = vi.fn();

    class MockEventSource {
      onerror: (() => void) | null = null;
      constructor(public url: string) {}
      addEventListener(type: string, cb: Listener) {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      }
      close = closeSpy;
    }

    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

    const { result, unmount } = renderHook(() => useArbitrageStream(true));

    await waitFor(() => {
      expect(listeners.has('snapshot')).toBe(true);
    });

    act(() => {
      for (const cb of listeners.get('snapshot') ?? []) {
        cb(new MessageEvent('snapshot', { data: JSON.stringify([makeOpp()]) }));
      }
    });

    expect(result.current.status).toBe('live');
    expect(result.current.opportunities).toHaveLength(1);

    act(() => {
      for (const cb of listeners.get('update') ?? []) {
        cb(
          new MessageEvent('update', {
            data: JSON.stringify({
              pair: 'BTC-USDT',
              opportunities: [makeOpp({ id: 'BTC-USDT:okx:gateio', pair: 'BTC-USDT' })],
              removedIds: ['ENS-USDT:okx:gateio'],
              updatedAtMs: Date.now(),
            }),
          }),
        );
      }
    });

    expect(result.current.opportunities.map((o) => o.pair)).toEqual(['BTC-USDT']);
    unmount();
    expect(closeSpy).toHaveBeenCalled();
  });

  it('renders full DashboardPage with AppShell, KPIs, Matrix, Filters, and Table', async () => {
    const listeners = new Map<string, Array<(e: MessageEvent<string>) => void>>();
    let latestEventSource: { onerror: (() => void) | null } | null = null;
    class MockEventSource {
      onerror: (() => void) | null = null;
      constructor(public url: string) {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        latestEventSource = this;
      }
      addEventListener(type: string, cb: (e: MessageEvent<string>) => void) {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      }
      close = vi.fn();
    }
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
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
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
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
    const user = userEvent.setup();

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
      expect(listeners.has('snapshot')).toBe(true);
    });

    act(() => {
      for (const cb of listeners.get('snapshot') ?? []) {
        cb(new MessageEvent('snapshot', { data: JSON.stringify([makeOpp()]) }));
      }
    });

    await waitFor(() => {
      expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();
    });
    expect(screen.getByTestId('fx-usdt-brl')).toHaveTextContent('R$ 5.70');

    // Matrix is collapsed by default; expand it before clicking cells
    const matrixToggle = screen.getByTestId('matrix-collapse-toggle');
    expect(matrixToggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(matrixToggle);
    expect(matrixToggle).toHaveAttribute('aria-expanded', 'true');

    // Toggle matrix cell and clear/select all
    await user.click(screen.getByTestId('matrix-cell-okx-gateio'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('89 / 90');

    await user.click(screen.getByTestId('matrix-clear'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('0 / 90');

    await user.click(screen.getByTestId('matrix-select-all'));
    expect(screen.getByTestId('kpi-active-routes')).toHaveTextContent('90 / 90');

    // Verify netSpreadPct sorting & aria-sort
    const spreadSortBtn = screen.getByRole('button', { name: /SPREAD LÍQ\./i });
    const spreadTh = spreadSortBtn.closest('th');
    expect(spreadTh).toHaveAttribute('aria-sort', 'descending');
    await user.click(spreadSortBtn);
    expect(spreadTh).toHaveAttribute('aria-sort', 'ascending');

    // Exercise favorite, manual refresh, hide row, and restore hidden rows
    await user.click(screen.getByLabelText('Favoritar par'));
    await user.click(screen.getByTestId('manual-refresh'));
    await user.click(screen.getByLabelText('Ocultar temporariamente'));
    expect(screen.queryByTestId('opportunity-row-ENS-USDT')).not.toBeInTheDocument();

    const restoreBtn = screen.getByTestId('restore-hidden-rows');
    await user.click(restoreBtn);
    expect(screen.getByTestId('opportunity-row-ENS-USDT')).toBeInTheDocument();

    // SSE disconnected banner on EventSource.onerror
    act(() => {
      latestEventSource?.onerror?.();
    });
    expect(screen.getByTestId('sse-disconnected-banner')).toBeInTheDocument();

    // Toggle theme and locale in AppShell
    await user.click(screen.getByTestId('theme-toggle'));
    expect(document.documentElement.dataset.theme).toBe('light');
    await user.selectOptions(screen.getByTestId('locale-toggle'), 'en');
    expect(i18n.language).toBe('en');

    // Restore pt-BR & dark for other tests
    await user.selectOptions(screen.getByTestId('locale-toggle'), 'pt-BR');
    await user.click(screen.getByTestId('theme-toggle'));

    // Verify filters persist in sessionStorage across navigation
    await user.click(screen.getByTestId('filter-spread-preset-1'));
    expect(window.sessionStorage.getItem('arb:dashboard:filters')).toContain('"spreadMin":1');
    globalThis.fetch = originalFetch;
  });
});
