import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { AppShell } from '../../app/layouts/AppShell.js';
import { useAuth } from '../auth/AuthContext.js';
import { apiClient, getAccessToken } from '../../shared/api/client.js';
import { formatTimeHms } from '../../shared/utils/formatters.js';
import { KpiSummaryRow } from './components/KpiSummaryRow.js';
import { OpportunitiesTable, type TableSortBy } from './components/OpportunitiesTable.js';
import { OpportunityFiltersBar } from './components/OpportunityFiltersBar.js';
import { RouteMatrix10x10 } from './components/RouteMatrix10x10.js';
import { useArbitrageStream } from './hooks/useArbitrageStream.js';

const ALL_DIRECTED_ROUTES: string[] = [];
for (const buy of EXCHANGE_IDS) {
  for (const sell of EXCHANGE_IDS) {
    if (buy !== sell) ALL_DIRECTED_ROUTES.push(`${buy}:${sell}`);
  }
}

const EXCHANGE_ID_SET = new Set<string>(EXCHANGE_IDS);
const FAVORITE_OPPORTUNITY_RE = /^[A-Z0-9]+-[A-Z0-9]+:([a-z0-9_]+):([a-z0-9_]+)$/;
const MAX_FAVORITE_LENGTH = 64;
const MAX_FAVORITE_PAIRS = 100;

function isValidFavoriteOpportunityId(entry: unknown): entry is string {
  if (typeof entry !== 'string') return false;
  if (entry.length > MAX_FAVORITE_LENGTH) return false;
  const match = FAVORITE_OPPORTUNITY_RE.exec(entry);
  if (!match) return false;
  const [, buy = '', sell = ''] = match;
  return buy !== sell && EXCHANGE_ID_SET.has(buy) && EXCHANGE_ID_SET.has(sell);
}

const FILTERS_STORAGE_KEY = 'arb:dashboard:filters';

const ALLOWED_SORT_BY = new Set<TableSortBy>([
  'netSpreadPct',
  'grossSpreadPct',
  'netProfitUsd',
  'liquidity',
  'updatedAtMs',
]);

interface StoredDashboardFilters {
  search: string;
  spreadMin: number;
  volumeMin: number;
  networkMatch: boolean;
  onlyFavorites: boolean;
  sortBy: TableSortBy;
  sortDir: 'asc' | 'desc';
}

const DEFAULT_FILTERS: StoredDashboardFilters = {
  search: '',
  spreadMin: 0,
  volumeMin: 0,
  networkMatch: false,
  onlyFavorites: false,
  sortBy: 'netSpreadPct',
  sortDir: 'desc',
};

function readStoredFilters(): StoredDashboardFilters {
  if (typeof window === 'undefined') return DEFAULT_FILTERS;
  try {
    const raw = window.sessionStorage.getItem(FILTERS_STORAGE_KEY);
    if (!raw) return DEFAULT_FILTERS;
    const parsed = JSON.parse(raw) as Partial<StoredDashboardFilters>;
    return {
      search: typeof parsed.search === 'string' ? parsed.search : '',
      spreadMin:
        typeof parsed.spreadMin === 'number' && Number.isFinite(parsed.spreadMin)
          ? Math.max(0, parsed.spreadMin)
          : 0,
      volumeMin:
        typeof parsed.volumeMin === 'number' && Number.isFinite(parsed.volumeMin)
          ? Math.max(0, parsed.volumeMin)
          : 0,
      networkMatch: Boolean(parsed.networkMatch),
      onlyFavorites: Boolean(parsed.onlyFavorites),
      sortBy:
        typeof parsed.sortBy === 'string' && ALLOWED_SORT_BY.has(parsed.sortBy as TableSortBy)
          ? (parsed.sortBy as TableSortBy)
          : 'netSpreadPct',
      sortDir: parsed.sortDir === 'asc' ? 'asc' : 'desc',
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { user, preferences, updatePreferences } = useAuth();
  const stream = useArbitrageStream(Boolean(user));
  const { opportunities, status, lastUpdatedMs, newIds, refetch } = stream;

  const { data: fxData } = useQuery({
    queryKey: ['fx-usdt-brl'],
    queryFn: () => apiClient.getUsdtBrlRate(),
    refetchInterval: 60_000,
    enabled: Boolean(user),
  });

  const [initialFilters] = useState<StoredDashboardFilters>(readStoredFilters);
  const [search, setSearch] = useState(initialFilters.search);
  const [spreadMin, setSpreadMin] = useState(initialFilters.spreadMin);
  const [volumeMin, setVolumeMin] = useState(initialFilters.volumeMin);
  const [networkMatch, setNetworkMatch] = useState(initialFilters.networkMatch);
  const [onlyFavorites, setOnlyFavorites] = useState(initialFilters.onlyFavorites);
  const [sortBy, setSortBy] = useState<TableSortBy>(initialFilters.sortBy);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialFilters.sortDir);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    try {
      const payload: StoredDashboardFilters = {
        search,
        spreadMin,
        volumeMin,
        networkMatch,
        onlyFavorites,
        sortBy,
        sortDir,
      };
      window.sessionStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota/access errors
    }
  }, [search, spreadMin, volumeMin, networkMatch, onlyFavorites, sortBy, sortDir]);

  const [disabledRoutes, setDisabledRoutes] = useState<string[]>(preferences.disabledRoutes);
  const [favoritePairs, setFavoritePairs] = useState<string[]>(preferences.favoritePairs);
  const [prefsError, setPrefsError] = useState(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRoutesRef = useRef<string[] | null>(null);
  const disabledRoutesRef = useRef(disabledRoutes);
  disabledRoutesRef.current = disabledRoutes;
  const favoritePairsRef = useRef(favoritePairs);
  favoritePairsRef.current = favoritePairs;
  const updatePreferencesRef = useRef(updatePreferences);
  updatePreferencesRef.current = updatePreferences;

  useEffect(() => {
    if (pendingRoutesRef.current === null) {
      setDisabledRoutes(preferences.disabledRoutes);
    }
    setFavoritePairs(preferences.favoritePairs);
  }, [preferences.disabledRoutes, preferences.favoritePairs]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      if (pendingRoutesRef.current !== null && getAccessToken()) {
        const pending = pendingRoutesRef.current;
        pendingRoutesRef.current = null;
        void updatePreferencesRef.current({ disabledRoutes: pending });
      }
    };
  }, []);

  const savePreferences = useCallback(
    async (patch: Parameters<typeof updatePreferences>[0]) => {
      const updated = await updatePreferences(patch);
      if (user && !updated) {
        setPrefsError(true);
      } else if (updated) {
        setPrefsError(false);
      }
    },
    [updatePreferences, user],
  );

  const persistRoutes = useCallback(
    (nextRoutes: string[]) => {
      disabledRoutesRef.current = nextRoutes;
      setDisabledRoutes(nextRoutes);
      pendingRoutesRef.current = nextRoutes;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        pendingRoutesRef.current = null;
        void savePreferences({ disabledRoutes: nextRoutes });
      }, 300);
    },
    [savePreferences],
  );

  const handleToggleRoute = useCallback(
    (routeKey: string) => {
      const set = new Set(disabledRoutesRef.current);
      if (set.has(routeKey)) {
        set.delete(routeKey);
      } else {
        set.add(routeKey);
      }
      persistRoutes(Array.from(set));
    },
    [persistRoutes],
  );

  const handleToggleBuyRow = useCallback(
    (buy: ExchangeId) => {
      const set = new Set(disabledRoutesRef.current);
      const rowRoutes = EXCHANGE_IDS.filter((sell) => sell !== buy).map((sell) => `${buy}:${sell}`);
      const allEnabled = rowRoutes.every((r) => !set.has(r));
      for (const r of rowRoutes) {
        if (allEnabled) {
          set.add(r);
        } else {
          set.delete(r);
        }
      }
      persistRoutes(Array.from(set));
    },
    [persistRoutes],
  );

  const handleToggleSellCol = useCallback(
    (sell: ExchangeId) => {
      const set = new Set(disabledRoutesRef.current);
      const colRoutes = EXCHANGE_IDS.filter((buy) => buy !== sell).map((buy) => `${buy}:${sell}`);
      const allEnabled = colRoutes.every((r) => !set.has(r));
      for (const r of colRoutes) {
        if (allEnabled) {
          set.add(r);
        } else {
          set.delete(r);
        }
      }
      persistRoutes(Array.from(set));
    },
    [persistRoutes],
  );

  const handleClearRoutes = useCallback(
    () => persistRoutes([...ALL_DIRECTED_ROUTES]),
    [persistRoutes],
  );
  const handleSelectAllRoutes = useCallback(() => persistRoutes([]), [persistRoutes]);

  const handleResetFilters = () => {
    setSearch('');
    setSpreadMin(0);
    setVolumeMin(0);
    setNetworkMatch(false);
    setOnlyFavorites(false);
  };

  const handleResetEmpty = () => {
    handleResetFilters();
    setHiddenIds(new Set());
    persistRoutes([]);
  };

  const hasActiveFilters = Boolean(
    search.trim() || spreadMin > 0 || volumeMin > 0 || networkMatch || onlyFavorites,
  );

  const handleToggleFavorite = useCallback(
    (opportunityId: string) => {
      const key = opportunityId.toUpperCase();
      const current = favoritePairsRef.current.filter(isValidFavoriteOpportunityId);
      const exists = current.some((entry) => entry.toUpperCase() === key);
      const next: string[] = [];
      const seen = new Set<string>();
      for (const entry of current) {
        const entryKey = entry.toUpperCase();
        if (exists && entryKey === key) continue;
        if (seen.has(entryKey)) continue;
        seen.add(entryKey);
        next.push(entry);
        if (next.length >= MAX_FAVORITE_PAIRS) break;
      }
      if (!exists && !seen.has(key) && next.length < MAX_FAVORITE_PAIRS) {
        next.push(opportunityId);
      }
      favoritePairsRef.current = next;
      setFavoritePairs(next);
      void savePreferences({ favoritePairs: next });
    },
    [savePreferences],
  );

  const handleHideRow = useCallback((id: string) => {
    setHiddenIds((prev) => new Set(prev).add(id));
  }, []);

  const handleSortChange = (col: TableSortBy) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const activeRouteKeyString = useMemo(() => {
    const keys = new Set<string>();
    for (const opp of opportunities) {
      keys.add(`${opp.buyExchange}:${opp.sellExchange}`);
    }
    return Array.from(keys).sort().join(',');
  }, [opportunities]);

  const activeRouteKeys = useMemo(
    () => (activeRouteKeyString ? new Set(activeRouteKeyString.split(',')) : new Set<string>()),
    [activeRouteKeyString],
  );

  const safeFavoritePairs = useMemo(
    () => favoritePairs.filter((p): p is string => typeof p === 'string'),
    [favoritePairs],
  );

  const { filteredItems, kpis, bestPair } = useMemo(() => {
    const disabledSet = new Set(disabledRoutes);
    const favSet = new Set(safeFavoritePairs.map((p) => p.toUpperCase()));
    const searchUpper = search.trim().toUpperCase();

    const minLiq = (o: (typeof opportunities)[number]) => {
      if (o.liquidityBuyUsd === null && o.liquiditySellUsd === null) return 0;
      if (o.liquidityBuyUsd === null) return o.liquiditySellUsd ?? 0;
      if (o.liquiditySellUsd === null) return o.liquidityBuyUsd ?? 0;
      return Math.min(o.liquidityBuyUsd, o.liquiditySellUsd);
    };

    const filtered = opportunities.filter((opp) => {
      if (hiddenIds.has(opp.id)) return false;
      if (disabledSet.has(`${opp.buyExchange}:${opp.sellExchange}`)) return false;
      if (searchUpper && !opp.pair.toUpperCase().includes(searchUpper)) return false;
      if (spreadMin > 0 && opp.netSpreadPct < spreadMin) return false;
      if (volumeMin > 0 && minLiq(opp) < volumeMin) return false;
      if (networkMatch && !opp.executable) return false;
      if (onlyFavorites && !favSet.has(opp.id.toUpperCase())) return false;
      return true;
    });

    const factor = sortDir === 'asc' ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      const getVal = (o: typeof a) => {
        switch (sortBy) {
          case 'grossSpreadPct':
            return o.grossSpreadPct;
          case 'netProfitUsd':
            return o.netProfitUsd;
          case 'liquidity':
            return minLiq(o);
          case 'updatedAtMs':
            return o.updatedAtMs;
          default:
            return o.netSpreadPct;
        }
      };
      const diff = (getVal(a) - getVal(b)) * factor;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    const validDisabledCount = disabledRoutes.filter((k) => {
      const [b, s] = k.split(':');
      return (
        b &&
        s &&
        b !== s &&
        (EXCHANGE_IDS as readonly string[]).includes(b) &&
        (EXCHANGE_IDS as readonly string[]).includes(s)
      );
    }).length;

    const executable = sorted.filter((o) => o.executable);
    const pool = executable.length > 0 ? executable : sorted;
    const bestOpp = pool.reduce<(typeof sorted)[number] | null>(
      (best, cur) => (!best || cur.netSpreadPct > best.netSpreadPct ? cur : best),
      null,
    );

    return {
      filteredItems: sorted,
      bestPair: bestOpp?.pair ?? null,
      kpis: {
        totalOpportunities: sorted.length,
        netProfitableCount: sorted.filter((o) => o.netProfitUsd > 0 && o.executable).length,
        bestSpread: bestOpp?.netSpreadPct ?? 0,
        totalLiquidityUsd: sorted.reduce((sum, o) => sum + minLiq(o), 0),
        activeRoutes: Math.max(0, ALL_DIRECTED_ROUTES.length - validDisabledCount),
        totalRoutes: ALL_DIRECTED_ROUTES.length,
      },
    };
  }, [
    opportunities,
    disabledRoutes,
    safeFavoritePairs,
    search,
    spreadMin,
    volumeMin,
    networkMatch,
    onlyFavorites,
    sortBy,
    sortDir,
    hiddenIds,
  ]);

  const statusDotClass =
    status === 'live'
      ? 'bg-[var(--accent-emerald)]'
      : status === 'connecting'
        ? 'bg-[var(--accent-amber)] animate-pulse'
        : 'bg-[var(--accent-rose)]';
  const statusText =
    status === 'live'
      ? t('dashboard.live')
      : status === 'connecting'
        ? t('dashboard.connecting')
        : t('dashboard.disconnected');

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              data-testid="sse-status-dot"
              className={`h-2.5 w-2.5 rounded-full ${statusDotClass}`}
              title={statusText}
            />
            <h1 className="text-lg font-bold tracking-tight">{t('dashboard.title')}</h1>
            <span className="text-xs text-[var(--text-muted)]">
              · <span aria-live="polite">{statusText}</span> ·{' '}
              {t('dashboard.lastUpdate', {
                time: lastUpdatedMs ? formatTimeHms(lastUpdatedMs) : '—',
              })}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div
              data-testid="fx-usdt-brl"
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]"
            >
              {t('dashboard.usdtBrl')}{' '}
              <span className="font-mono font-bold text-[var(--text-primary)]">
                {fxData?.rate ? `R$ ${fxData.rate.toFixed(2)}` : '—'}
              </span>
            </div>
          </div>
        </div>

        {prefsError && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--accent-amber)]/40 bg-[var(--accent-amber)]/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[var(--text-primary)]"
          >
            <span>{t('dashboard.prefsError')}</span>
            <button
              type="button"
              onClick={() => setPrefsError(false)}
              aria-label={t('dashboard.dismiss')}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {status === 'disconnected' && (
          <div
            role="alert"
            data-testid="sse-disconnected-banner"
            className="sticky top-14 z-20 rounded-xl border border-[var(--accent-rose)] bg-[var(--bg-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[var(--accent-rose)] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-[var(--accent-rose)]">
                  {t('dashboard.sse.disconnectedTitle')}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {t('dashboard.sse.disconnectedDesc', {
                    time: lastUpdatedMs ? formatTimeHms(lastUpdatedMs) : '—',
                  })}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const reconnect = (stream as unknown as { reconnect?: () => void }).reconnect;
                if (reconnect) {
                  reconnect();
                } else {
                  void refetch();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-rose)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('dashboard.sse.reconnect')}
            </button>
          </div>
        )}

        <KpiSummaryRow kpis={kpis} bestPair={bestPair} />

        <RouteMatrix10x10
          disabledRoutes={disabledRoutes}
          activeRouteKeys={activeRouteKeys}
          onToggleRoute={handleToggleRoute}
          onToggleBuyRow={handleToggleBuyRow}
          onToggleSellCol={handleToggleSellCol}
          onClearAll={handleClearRoutes}
          onSelectAll={handleSelectAllRoutes}
          defaultExpanded={false}
        />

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
          hasActiveFilters={hasActiveFilters}
          onResetAll={handleResetFilters}
        />

        <OpportunitiesTable
          items={filteredItems}
          favoritePairs={safeFavoritePairs}
          newIds={newIds}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSortChange}
          onToggleFavorite={handleToggleFavorite}
          onHideRow={handleHideRow}
          hiddenCount={hiddenIds.size}
          onRestoreHidden={() => setHiddenIds(new Set())}
          onResetEmpty={handleResetEmpty}
        />
      </div>
    </AppShell>
  );
}
