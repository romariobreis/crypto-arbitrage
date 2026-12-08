import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { OpportunityEvent } from '@arb/contracts';
import { Eye, EyeOff, RotateCcw, Star } from 'lucide-react';
import {
  EXCHANGE_COLORS,
  EXCHANGE_LABELS,
  EXCHANGE_SHORT,
  formatCompactUsd,
  formatPct,
  formatPrice,
  formatUsd,
} from '../../../shared/utils/formatters.js';

export type TableSortBy =
  'netSpreadPct' | 'grossSpreadPct' | 'netProfitUsd' | 'liquidity' | 'updatedAtMs';

interface OpportunitiesTableProps {
  items: OpportunityEvent[];
  favoritePairs: string[];
  newIds: Set<string>;
  sortBy: TableSortBy;
  sortDir: 'asc' | 'desc';
  onSortChange: (col: TableSortBy) => void;
  onToggleFavorite: (pair: string) => void;
  onHideRow: (id: string) => void;
  hiddenCount?: number;
  onRestoreHidden?: () => void;
  onResetEmpty?: () => void;
}

function getMinSideLiquidity(opp: OpportunityEvent): number {
  const buy = opp.liquidityBuyUsd ?? 0;
  const sell = opp.liquiditySellUsd ?? 0;
  if (opp.liquidityBuyUsd === null && opp.liquiditySellUsd === null) return 0;
  if (opp.liquidityBuyUsd === null) return sell;
  if (opp.liquiditySellUsd === null) return buy;
  return Math.min(buy, sell);
}

export function OpportunitiesTable({
  items,
  favoritePairs,
  newIds,
  sortBy,
  sortDir,
  onSortChange,
  onToggleFavorite,
  onHideRow,
  hiddenCount = 0,
  onRestoreHidden,
  onResetEmpty,
}: OpportunitiesTableProps) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const favoriteSet = new Set(favoritePairs.map((p) => p.toUpperCase()));

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 5000);
    return () => clearInterval(id);
  }, []);

  const renderSortArrow = (col: TableSortBy) => {
    if (sortBy !== col) return '↕';
    return sortDir === 'asc' ? '↑' : '↓';
  };

  const getAriaSort = (col: TableSortBy): 'ascending' | 'descending' | 'none' => {
    if (sortBy !== col) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  const formatAge = (updatedAtMs: number) => {
    const diffSec = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));
    if (diffSec < 10) return t('dashboard.table.justNow');
    if (diffSec < 60) return t('dashboard.table.secondsAgo', { count: diffSec });
    return t('dashboard.table.minutesAgo', { count: Math.floor(diffSec / 60) });
  };

  const getAgeMeta = (updatedAtMs: number) => {
    const diffSec = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));
    if (diffSec < 15) return { colorClass: 'text-[var(--accent-emerald)]', isStale: false };
    if (diffSec <= 45) return { colorClass: 'text-[var(--accent-amber)]', isStale: false };
    return { colorClass: 'text-[var(--accent-rose)]', isStale: true };
  };

  return (
    <section
      aria-label={t('dashboard.table.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] tabular-nums">
          {t('dashboard.table.title')} · {items.length}
        </h2>
        {hiddenCount > 0 && onRestoreHidden && (
          <button
            type="button"
            data-testid="restore-hidden-rows"
            onClick={onRestoreHidden}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer tabular-nums"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{t('dashboard.table.hiddenCount', { count: hiddenCount })}</span>
            <span className="text-[var(--accent-indigo)] font-semibold">
              {t('dashboard.table.restoreHidden')}
            </span>
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="py-12 px-4 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">{t('dashboard.table.empty')}</p>
          {onResetEmpty && (
            <button
              type="button"
              data-testid="empty-reset-cta"
              onClick={onResetEmpty}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-indigo)] bg-[var(--accent-indigo)]/15 px-3.5 py-2 text-xs font-semibold text-[var(--accent-indigo)] hover:bg-[var(--accent-indigo)]/25 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('dashboard.table.resetEmptyCta')}
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2.5 pl-4 pr-2 w-8" />
                <th className="py-2.5 px-3">{t('dashboard.table.colPair')}</th>
                <th className="py-2.5 px-3">{t('dashboard.table.colRoute')}</th>
                <th className="py-2.5 px-3">{t('dashboard.table.colPrices')}</th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('netSpreadPct')}>
                  <button
                    type="button"
                    onClick={() => onSortChange('netSpreadPct')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('dashboard.table.colNetSpread')}{' '}
                    <span>{renderSortArrow('netSpreadPct')}</span>
                  </button>
                </th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('liquidity')}>
                  <button
                    type="button"
                    onClick={() => onSortChange('liquidity')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('dashboard.table.colLiquidity')} <span>{renderSortArrow('liquidity')}</span>
                  </button>
                </th>
                <th className="py-2.5 px-3">{t('dashboard.table.colNetworks')}</th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('netProfitUsd')}>
                  <button
                    type="button"
                    onClick={() => onSortChange('netProfitUsd')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('dashboard.table.colNet1k')} <span>{renderSortArrow('netProfitUsd')}</span>
                  </button>
                </th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('updatedAtMs')}>
                  <button
                    type="button"
                    onClick={() => onSortChange('updatedAtMs')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('dashboard.table.colAge')} <span>{renderSortArrow('updatedAtMs')}</span>
                  </button>
                </th>
                <th className="py-2.5 pl-3 pr-4 text-right">{t('dashboard.table.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((opp) => {
                const isFav = favoriteSet.has(opp.pair.toUpperCase());
                const isNew = newIds.has(opp.id);
                const minLiq = getMinSideLiquidity(opp);
                const buyLiq = opp.liquidityBuyUsd ?? 0;
                const sellLiq = opp.liquiditySellUsd ?? 0;
                const maxLiq = Math.max(buyLiq, sellLiq, 1);
                const [base, quote] = opp.pair.split('-');
                const ageMeta = getAgeMeta(opp.updatedAtMs);

                return (
                  <tr
                    key={opp.id}
                    data-testid={`opportunity-row-${opp.pair}`}
                    className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-elevated)]/50 transition"
                  >
                    <td className="py-3 pl-4 pr-2">
                      <button
                        type="button"
                        aria-label={t('dashboard.table.toggleFavorite')}
                        aria-pressed={isFav}
                        onClick={() => onToggleFavorite(opp.pair)}
                        className={`cursor-pointer ${isFav ? 'text-[var(--accent-amber)]' : 'text-[var(--text-muted)] hover:text-[var(--accent-amber)]'}`}
                      >
                        <Star className="w-4 h-4" fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <Link
                        to={`/opportunities/${encodeURIComponent(opp.id)}`}
                        className="font-bold text-sm text-[var(--text-primary)] hover:text-[var(--accent-indigo)]"
                      >
                        {base}
                        <span className="font-normal text-[var(--text-muted)]">/{quote}</span>
                      </Link>
                      {isNew && (
                        <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--accent-emerald)]/15 text-[var(--accent-emerald)]">
                          {t('dashboard.table.newBadge')}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: EXCHANGE_COLORS[opp.buyExchange] }}
                        />
                        <span className="font-medium">{EXCHANGE_LABELS[opp.buyExchange]}</span>
                        <span className="text-[var(--text-muted)]">→</span>
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: EXCHANGE_COLORS[opp.sellExchange] }}
                        />
                        <span className="font-medium">{EXCHANGE_LABELS[opp.sellExchange]}</span>
                        <span className="sr-only">
                          {EXCHANGE_SHORT[opp.buyExchange]} {EXCHANGE_SHORT[opp.sellExchange]}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                      <div className="text-[var(--accent-emerald)]">
                        <span className="text-[10px] text-[var(--text-muted)] mr-1">ASK</span>
                        {formatPrice(opp.buyAsk)}
                      </div>
                      <div className="text-[var(--accent-rose)]">
                        <span className="text-[10px] text-[var(--text-muted)] mr-1">BID</span>
                        {formatPrice(opp.sellBid)}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div
                        className={`text-sm font-bold font-mono tabular-nums ${
                          opp.executable && opp.netSpreadPct > 0
                            ? 'text-[var(--accent-emerald)]'
                            : 'text-[var(--accent-rose)]'
                        }`}
                      >
                        {formatPct(opp.netSpreadPct)}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                        {t('dashboard.table.grossLabel', {
                          value: formatPct(opp.grossSpreadPct),
                        })}
                      </div>
                      {opp.depth && opp.depth.length > 0 && (
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                          {opp.depth.map((band) => (
                            <span
                              key={band.notional}
                              className={
                                band.effectiveSpread > 0
                                  ? 'text-[var(--accent-emerald)]'
                                  : 'text-[var(--accent-rose)]'
                              }
                            >
                              {band.effectiveSpread.toFixed(1)}% @ ${band.notional / 1000}k
                            </span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 min-w-[160px]">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
                        <span className="text-[var(--accent-emerald)]">
                          {t('dashboard.table.buyLabel')}
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--accent-emerald)]"
                            style={{ width: `${Math.min(100, (buyLiq / maxLiq) * 100)}%` }}
                          />
                        </div>
                        <span>{formatCompactUsd(opp.liquidityBuyUsd)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums mt-1">
                        <span className="text-[var(--accent-rose)]">
                          {t('dashboard.table.sellLabel')}
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--accent-rose)]"
                            style={{ width: `${Math.min(100, (sellLiq / maxLiq) * 100)}%` }}
                          />
                        </div>
                        <span>{formatCompactUsd(opp.liquiditySellUsd)}</span>
                      </div>
                      <div className="mt-1 text-[10px] font-mono tabular-nums text-[var(--accent-amber)]">
                        ↓ {formatCompactUsd(minLiq)}
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      {opp.compatibleNetworks.length > 0 ? (
                        <div className="flex flex-wrap gap-1 max-w-[140px]">
                          {opp.compatibleNetworks.slice(0, 3).map((net) => (
                            <span
                              key={net}
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[var(--accent-indigo)]/15 text-[var(--accent-indigo)] border border-[var(--accent-indigo)]/30"
                            >
                              {net}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--accent-rose)]">
                          {t('dashboard.table.noNetwork')}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div
                        className={`font-mono font-bold text-sm tabular-nums ${
                          opp.netProfitUsd > 0 && opp.executable
                            ? 'text-[var(--accent-emerald)]'
                            : 'text-[var(--accent-rose)]'
                        }`}
                      >
                        {formatUsd(opp.netProfitUsd, true)}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {t('dashboard.table.net1kSub')}
                      </div>
                    </td>

                    <td
                      className={`py-3 px-3 whitespace-nowrap font-medium tabular-nums ${ageMeta.colorClass}`}
                    >
                      <span>{formatAge(opp.updatedAtMs)}</span>
                      {ageMeta.isStale && (
                        <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--accent-rose)]/15 text-[var(--accent-rose)]">
                          {t('dashboard.table.staleBadge')}
                        </span>
                      )}
                    </td>

                    <td className="py-3 pl-3 pr-4 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/opportunities/${encodeURIComponent(opp.id)}`}
                          aria-label={t('dashboard.table.viewDetail')}
                          title={t('dashboard.table.viewDetail')}
                          className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => onHideRow(opp.id)}
                          aria-label={t('dashboard.table.hideRow')}
                          title={t('dashboard.table.hideRow')}
                          className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent-rose)]/50 hover:text-[var(--accent-rose)] transition cursor-pointer"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
