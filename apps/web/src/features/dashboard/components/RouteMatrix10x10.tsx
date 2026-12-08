import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  EXCHANGE_COLORS,
  EXCHANGE_LABELS,
  EXCHANGE_SHORT,
  EXCHANGE_TEXT_ON_COLOR,
} from '../../../shared/utils/formatters.js';

interface RouteMatrix10x10Props {
  disabledRoutes: string[];
  activeRouteKeys: Set<string>;
  onToggleRoute: (routeKey: string) => void;
  onToggleBuyRow?: (buy: ExchangeId) => void;
  onToggleSellCol?: (sell: ExchangeId) => void;
  onClearAll: () => void;
  onSelectAll: () => void;
  defaultExpanded?: boolean;
}

export const RouteMatrix10x10 = memo(function RouteMatrix10x10({
  disabledRoutes,
  activeRouteKeys,
  onToggleRoute,
  onToggleBuyRow,
  onToggleSellCol,
  onClearAll,
  onSelectAll,
  defaultExpanded = true,
}: RouteMatrix10x10Props) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const disabledSet = new Set(disabledRoutes);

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

  return (
    <section
      aria-label={t('dashboard.matrix.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="matrix-collapse-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] hover:text-[var(--accent-indigo)] cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
            )}
            <span>{t('dashboard.matrix.title')}</span>
            <span className="sr-only">
              {expanded ? t('dashboard.matrix.collapse') : t('dashboard.matrix.expand')}
            </span>
          </button>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            {t('dashboard.matrix.summary', {
              active: 90 - validDisabledCount,
              total: 90,
              live: activeRouteKeys.size,
            })}
          </span>
        </div>

        {expanded && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="matrix-clear"
              onClick={onClearAll}
              className="rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t('dashboard.matrix.clear')}
            </button>
            <button
              type="button"
              data-testid="matrix-select-all"
              onClick={onSelectAll}
              className="rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t('dashboard.matrix.selectAll')}
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <>
          <p className="text-xs text-[var(--text-muted)] mt-2 mb-3">{t('dashboard.matrix.hint')}</p>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[816px] table-fixed border-collapse text-xs">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="w-[136px] p-2 text-left font-medium italic text-[var(--text-muted)]"
                  >
                    {t('dashboard.matrix.buySellHeader')}
                  </th>
                  {EXCHANGE_IDS.map((sellEx) => (
                    <th
                      key={sellEx}
                      scope="col"
                      className="p-1.5 text-center font-medium text-[var(--text-secondary)] min-w-[68px]"
                    >
                      <button
                        type="button"
                        data-testid={`matrix-sell-col-${sellEx}`}
                        aria-label={t('dashboard.matrix.toggleSellColAria', {
                          exchange: EXCHANGE_LABELS[sellEx],
                        })}
                        onClick={() => onToggleSellCol?.(sellEx)}
                        className="w-full flex flex-col items-center gap-1 rounded py-0.5 hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <span
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold"
                          style={{
                            backgroundColor: EXCHANGE_COLORS[sellEx],
                            color: EXCHANGE_TEXT_ON_COLOR[sellEx],
                          }}
                        >
                          {EXCHANGE_SHORT[sellEx].slice(0, 2)}
                        </span>
                        <span className="text-[10px] truncate max-w-[56px]">
                          {EXCHANGE_LABELS[sellEx]}
                        </span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {EXCHANGE_IDS.map((buyEx: ExchangeId) => (
                  <tr key={buyEx} className="border-t border-[var(--border-subtle)]/50">
                    <th
                      scope="row"
                      className="w-[136px] py-1 px-1.5 text-left font-medium text-[var(--text-secondary)] whitespace-nowrap"
                    >
                      <button
                        type="button"
                        data-testid={`matrix-buy-row-${buyEx}`}
                        aria-label={t('dashboard.matrix.toggleBuyRowAria', {
                          exchange: EXCHANGE_LABELS[buyEx],
                        })}
                        onClick={() => onToggleBuyRow?.(buyEx)}
                        className="w-full inline-flex items-center justify-start gap-2 rounded px-1.5 py-0.5 hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <span
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                          style={{
                            backgroundColor: EXCHANGE_COLORS[buyEx],
                            color: EXCHANGE_TEXT_ON_COLOR[buyEx],
                          }}
                        >
                          {EXCHANGE_SHORT[buyEx].slice(0, 2)}
                        </span>
                        <span className="truncate">{EXCHANGE_LABELS[buyEx]}</span>
                      </button>
                    </th>
                    {EXCHANGE_IDS.map((sellEx: ExchangeId) => {
                      const isDiagonal = buyEx === sellEx;
                      const routeKey = `${buyEx}:${sellEx}`;
                      const isEnabled = !isDiagonal && !disabledSet.has(routeKey);
                      const hasActiveOpp = !isDiagonal && activeRouteKeys.has(routeKey);

                      if (isDiagonal) {
                        return (
                          <td
                            key={sellEx}
                            className="p-1 text-center bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/30"
                          >
                            <span className="sr-only">—</span>
                          </td>
                        );
                      }

                      const baseAria = t('dashboard.matrix.toggleRouteAria', {
                        buy: EXCHANGE_LABELS[buyEx],
                        sell: EXCHANGE_LABELS[sellEx],
                      });
                      const ariaLabel = hasActiveOpp
                        ? `${baseAria} ${t('dashboard.matrix.activeSuffix')}`
                        : baseAria;

                      return (
                        <td
                          key={sellEx}
                          className="p-1 text-center border border-[var(--border-subtle)]/30"
                        >
                          <button
                            type="button"
                            data-testid={`matrix-cell-${buyEx}-${sellEx}`}
                            aria-pressed={isEnabled}
                            aria-label={ariaLabel}
                            onClick={() => onToggleRoute(routeKey)}
                            className={`w-full h-7 rounded flex items-center justify-center gap-1 transition cursor-pointer ${
                              isEnabled
                                ? 'bg-[var(--bg-elevated)] border border-[var(--control-border)] hover:border-[var(--accent-indigo)] text-[var(--accent-indigo)]'
                                : 'bg-[var(--bg-canvas)] border border-[var(--control-border)] hover:border-[var(--border-strong)] text-[var(--text-muted)]'
                            }`}
                          >
                            <span className="text-[10px] font-bold leading-none">
                              {isEnabled ? '✓' : '–'}
                            </span>
                            {hasActiveOpp && (
                              <span
                                data-testid={`matrix-active-${buyEx}-${sellEx}`}
                                className="h-1.5 w-1.5 rounded-full bg-[var(--accent-emerald)]"
                              />
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[var(--bg-elevated)] border border-[var(--border-strong)]" />
              {t('dashboard.matrix.legendEnabled')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[var(--bg-canvas)] border border-[var(--border-subtle)]" />
              {t('dashboard.matrix.legendDisabled')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--accent-emerald)]" />
              {t('dashboard.matrix.legendActive')}
            </span>
          </div>
        </>
      )}
    </section>
  );
});
