import { useTranslation } from 'react-i18next';
import { EXCHANGE_IDS, type ExchangeId } from '@arb/domain';
import {
  EXCHANGE_COLORS,
  EXCHANGE_LABELS,
  EXCHANGE_SHORT,
} from '../../../shared/utils/formatters.js';

interface RouteMatrix10x10Props {
  disabledRoutes: string[];
  activeRouteKeys: Set<string>;
  onToggleRoute: (routeKey: string) => void;
  onClearAll: () => void;
  onSelectAll: () => void;
}

export function RouteMatrix10x10({
  disabledRoutes,
  activeRouteKeys,
  onToggleRoute,
  onClearAll,
  onSelectAll,
}: RouteMatrix10x10Props) {
  const { t } = useTranslation();
  const disabledSet = new Set(disabledRoutes);

  return (
    <section
      aria-label={t('dashboard.matrix.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
            {t('dashboard.matrix.title')}
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('dashboard.matrix.hint')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="matrix-clear"
            onClick={onClearAll}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {t('dashboard.matrix.clear')}
          </button>
          <button
            type="button"
            data-testid="matrix-select-all"
            onClick={onSelectAll}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {t('dashboard.matrix.selectAll')}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="p-2 text-left font-medium italic text-[var(--text-muted)] min-w-[110px]">
                {t('dashboard.matrix.buySellHeader')}
              </th>
              {EXCHANGE_IDS.map((sellEx) => (
                <th
                  key={sellEx}
                  className="p-1.5 text-center font-medium text-[var(--text-secondary)] min-w-[54px]"
                >
                  <div className="flex flex-col items-center gap-1">
                    <span
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[9px] font-bold text-slate-950"
                      style={{ backgroundColor: EXCHANGE_COLORS[sellEx] }}
                    >
                      {EXCHANGE_SHORT[sellEx].slice(0, 2)}
                    </span>
                    <span className="text-[10px] truncate max-w-[56px]">
                      {EXCHANGE_LABELS[sellEx]}
                    </span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {EXCHANGE_IDS.map((buyEx: ExchangeId) => (
              <tr key={buyEx} className="border-t border-[var(--border-subtle)]/50">
                <th
                  scope="row"
                  className="py-1.5 px-2 text-right font-medium text-[var(--text-secondary)] whitespace-nowrap"
                >
                  <span className="inline-flex items-center justify-end gap-2">
                    <span>{EXCHANGE_LABELS[buyEx]}</span>
                    <span
                      className="inline-flex h-4 w-4 items-center justify-center rounded text-[8px] font-bold text-slate-950"
                      style={{ backgroundColor: EXCHANGE_COLORS[buyEx] }}
                    >
                      {EXCHANGE_SHORT[buyEx].slice(0, 2)}
                    </span>
                  </span>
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

                  return (
                    <td
                      key={sellEx}
                      className="p-1 text-center border border-[var(--border-subtle)]/30"
                    >
                      <button
                        type="button"
                        data-testid={`matrix-cell-${buyEx}-${sellEx}`}
                        aria-pressed={isEnabled}
                        aria-label={t('dashboard.matrix.toggleRouteAria', {
                          buy: EXCHANGE_LABELS[buyEx],
                          sell: EXCHANGE_LABELS[sellEx],
                        })}
                        onClick={() => onToggleRoute(routeKey)}
                        className={`w-full h-7 rounded flex items-center justify-center gap-1 transition cursor-pointer ${
                          isEnabled
                            ? 'bg-indigo-500/10 hover:bg-indigo-500/20'
                            : 'bg-transparent opacity-35 hover:opacity-70'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isEnabled ? 'bg-indigo-400' : 'bg-[var(--text-muted)]'
                          }`}
                        />
                        {hasActiveOpp && (
                          <span
                            data-testid={`matrix-active-${buyEx}-${sellEx}`}
                            className="h-1.5 w-1.5 rounded-full bg-emerald-400"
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
          <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500/30 border border-indigo-400/50" />
          {t('dashboard.matrix.legendEnabled')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)]" />
          {t('dashboard.matrix.legendDisabled')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          {t('dashboard.matrix.legendActive')}
        </span>
      </div>
    </section>
  );
}
