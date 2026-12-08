import { useTranslation } from 'react-i18next';
import type { ArbitrageKpiSummary } from '../../../shared/api/types.js';
import { formatCompactUsd, formatPct } from '../../../shared/utils/formatters.js';

interface KpiSummaryRowProps {
  kpis: ArbitrageKpiSummary;
  bestPair?: string | null;
}

export function KpiSummaryRow({ kpis, bestPair }: KpiSummaryRowProps) {
  const { t } = useTranslation();

  const cards = [
    {
      testId: 'kpi-opportunities',
      label: t('dashboard.kpis.opportunities'),
      value: String(kpis.totalOpportunities),
      accent: 'text-[var(--accent-indigo)]',
      sub: t('dashboard.kpis.opportunitiesSub'),
    },
    {
      testId: 'kpi-net-profitable',
      label: t('dashboard.kpis.netProfitable'),
      value: String(kpis.netProfitableCount),
      accent:
        kpis.netProfitableCount > 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--text-primary)]',
      sub: t('dashboard.kpis.netProfitableSub'),
    },
    {
      testId: 'kpi-best-spread',
      label: t('dashboard.kpis.bestSpread'),
      value: kpis.totalOpportunities > 0 ? formatPct(kpis.bestSpread) : '—',
      accent:
        kpis.bestSpread > 0
          ? 'text-[var(--accent-emerald)]'
          : kpis.bestSpread < 0
            ? 'text-[var(--accent-rose)]'
            : 'text-[var(--text-primary)]',
      sub: bestPair ? bestPair.replace('-', '/') : t('dashboard.kpis.bestSpreadEmpty'),
    },
    {
      testId: 'kpi-total-liquidity',
      label: t('dashboard.kpis.totalLiquidity'),
      value: formatCompactUsd(kpis.totalLiquidityUsd),
      accent: 'text-[var(--text-primary)]',
      sub: t('dashboard.kpis.totalLiquiditySub'),
    },
    {
      testId: 'kpi-active-routes',
      label: t('dashboard.kpis.activeRoutes'),
      value: `${kpis.activeRoutes} / ${kpis.totalRoutes}`,
      accent: 'text-[var(--text-primary)]',
      sub: t('dashboard.kpis.activeRoutesSub'),
    },
  ];

  return (
    <section
      aria-label="KPI Summary"
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)] overflow-hidden"
    >
      {cards.map((card) => (
        <div key={card.testId} data-testid={card.testId} className="px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {card.label}
          </div>
          <div className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${card.accent}`}>
            {card.value}
          </div>
          <div className="mt-1 text-xs text-[var(--text-muted)] truncate">{card.sub}</div>
        </div>
      ))}
    </section>
  );
}
