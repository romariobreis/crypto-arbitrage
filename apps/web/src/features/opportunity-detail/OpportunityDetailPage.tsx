import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { AppShell } from '../../app/layouts/AppShell.js';
import { ApiError, apiClient } from '../../shared/api/client.js';
import {
  EXCHANGE_LABELS,
  formatPct,
  formatTimeHms,
  formatUsd,
} from '../../shared/utils/formatters.js';
import { CompatibleNetworksCard } from './components/CompatibleNetworksCard.js';
import { DepthSpreadTable } from './components/DepthSpreadTable.js';
import { ExchangeActionCards } from './components/ExchangeActionCards.js';
import { NetProfitCalculator } from './components/NetProfitCalculator.js';
import { OrderBookPanel } from './components/OrderBookPanel.js';

export function OpportunityDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams<{ id: string }>();

  const {
    data: detail,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['opportunity-detail', id],
    queryFn: () => apiClient.getArbitrageDetail(id),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.error instanceof ApiError && query.state.error.status === 404 ? false : 5_000,
  });

  const isNotFound = error instanceof ApiError && error.status === 404;

  const { data: buyBook } = useQuery({
    queryKey: ['orderbook', detail?.buyExchange, detail?.pair],
    queryFn: () => apiClient.getOrderBook(detail!.buyExchange, detail!.pair),
    enabled: Boolean(detail) && !isError,
    refetchInterval: 10_000,
  });

  const { data: sellBook } = useQuery({
    queryKey: ['orderbook', detail?.sellExchange, detail?.pair],
    queryFn: () => apiClient.getOrderBook(detail!.sellExchange, detail!.pair),
    enabled: Boolean(detail) && !isError,
    refetchInterval: 10_000,
  });

  if (isLoading) {
    return (
      <AppShell breadcrumbTail={id}>
        <div className="py-12 text-center text-sm text-[var(--text-muted)]">...</div>
      </AppShell>
    );
  }

  if (!detail || (isError && isNotFound)) {
    return (
      <AppShell>
        <div className="space-y-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('detail.back')}
          </Link>
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-[var(--accent-rose)]"
          >
            {t('detail.notFound')}
          </div>
        </div>
      </AppShell>
    );
  }

  const [base, quote] = detail.pair.split('-');
  const buyLabel = EXCHANGE_LABELS[detail.buyExchange];
  const sellLabel = EXCHANGE_LABELS[detail.sellExchange];
  const isViable = detail.executable && detail.netSpreadPct > 0 && detail.netProfitUsd > 0;

  return (
    <AppShell breadcrumbTail={detail.pair}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link
            to="/"
            data-testid="back-to-dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('detail.back')}
          </Link>
        </div>

        <section
          aria-labelledby="opportunity-hero-title"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className={`min-w-12 h-11 px-3 rounded-lg shrink-0 whitespace-nowrap flex items-center justify-center font-mono font-bold border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] ${
                  (base?.length ?? 0) > 5 ? 'text-xs' : 'text-sm'
                }`}
              >
                {base}
              </div>
              <div>
                <h1
                  id="opportunity-hero-title"
                  className="text-2xl font-extrabold tracking-tight flex flex-wrap items-center gap-2"
                >
                  <span>
                    {base}
                    <span className="text-[var(--text-muted)] font-normal">/{quote}</span>
                  </span>
                  {!detail.executable && (
                    <span
                      data-testid="infeasible-badge"
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-[var(--accent-rose)] border border-rose-500/30"
                    >
                      {t('detail.infeasibleBadge')}
                    </span>
                  )}
                </h1>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  {t('detail.buyAt')}{' '}
                  <strong className="text-[var(--text-primary)]">{buyLabel}</strong> →{' '}
                  {t('detail.sellAt')}{' '}
                  <strong className="text-[var(--text-primary)]">{sellLabel}</strong>
                </p>
              </div>
            </div>

            <div className="text-right">
              <div
                data-testid="hero-net-spread-card"
                className={`inline-block rounded-xl border px-4 py-2.5 ${
                  isViable
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-rose-500/40 bg-rose-500/10'
                }`}
              >
                <div
                  className={`text-[10px] font-bold uppercase ${
                    isViable ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'
                  }`}
                >
                  {t('detail.netSpread')}
                </div>
                <div
                  className={`text-2xl font-extrabold font-mono tabular-nums ${
                    isViable ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'
                  }`}
                >
                  {formatPct(detail.netSpreadPct)}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
                  {t('detail.per1k', {
                    profit: formatUsd(detail.netProfitUsd, true),
                    gross: formatPct(detail.grossSpreadPct),
                  })}
                </div>
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                {t('detail.updatedAt', { time: formatTimeHms(detail.updatedAtMs) })}
              </div>
            </div>
          </div>
        </section>

        {detail.estimatedFees && (
          <div
            data-testid="estimated-fees-banner"
            role="status"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-[var(--accent-amber)]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{t('detail.estimatedBanner')}</span>
          </div>
        )}

        <CompatibleNetworksCard
          coin={base ?? ''}
          compatibleNetworks={detail.compatibleNetworks}
          recommendedNetwork={detail.recommendedNetwork}
          infeasibleReason={detail.infeasibleReason}
          buyExchangeMeta={detail.buyExchangeMeta}
        />

        <DepthSpreadTable depth={detail.depth} />

        <OrderBookPanel
          buyAsks={buyBook?.asks ?? []}
          sellBids={sellBook?.bids ?? []}
          buyExchangeLabel={buyLabel}
          sellExchangeLabel={sellLabel}
        />

        <NetProfitCalculator key={detail.id} detail={detail} />

        <ExchangeActionCards detail={detail} />
      </div>
    </AppShell>
  );
}
