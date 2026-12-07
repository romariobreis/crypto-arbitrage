import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { AppShell } from '../../app/layouts/AppShell.js';
import { apiClient } from '../../shared/api/client.js';
import {
  EXCHANGE_LABELS,
  formatCompactUsd,
  formatPct,
  formatPrice,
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
  } = useQuery({
    queryKey: ['opportunity-detail', id],
    queryFn: () => apiClient.getArbitrageDetail(id),
    enabled: Boolean(id),
    refetchInterval: 5_000,
  });

  const { data: buyBook } = useQuery({
    queryKey: ['orderbook', detail?.buyExchange, detail?.pair],
    queryFn: () => apiClient.getOrderBook(detail!.buyExchange, detail!.pair),
    enabled: Boolean(detail),
    refetchInterval: 10_000,
  });

  const { data: sellBook } = useQuery({
    queryKey: ['orderbook', detail?.sellExchange, detail?.pair],
    queryFn: () => apiClient.getOrderBook(detail!.sellExchange, detail!.pair),
    enabled: Boolean(detail),
    refetchInterval: 10_000,
  });

  if (isLoading) {
    return (
      <AppShell breadcrumbTail={id}>
        <div className="py-12 text-center text-sm text-[var(--text-muted)]">...</div>
      </AppShell>
    );
  }

  if (isError || !detail) {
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
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-400">
            {t('detail.notFound')}
          </div>
        </div>
      </AppShell>
    );
  }

  const [base, quote] = detail.pair.split('-');
  const buyLabel = EXCHANGE_LABELS[detail.buyExchange];
  const sellLabel = EXCHANGE_LABELS[detail.sellExchange];
  const minLiq = Math.min(
    detail.liquidityBuyUsd ?? detail.liquiditySellUsd ?? 0,
    detail.liquiditySellUsd ?? detail.liquidityBuyUsd ?? 0,
  );

  const combinedBids = buyBook?.bids ?? sellBook?.bids ?? [];
  const combinedAsks = buyBook?.asks ?? sellBook?.asks ?? [];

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

        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center font-bold text-sm text-indigo-300">
                {base}
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">
                  {t('detail.opportunityLabel')}
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight">
                  {base}
                  <span className="text-[var(--text-muted)] font-normal">/{quote}</span>
                  <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-300">
                    {t('nav.spotSpot')}
                  </span>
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
              <div className="inline-block rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5">
                <div className="text-[10px] font-bold uppercase text-emerald-400">
                  {t('detail.netSpread')}
                </div>
                <div className="text-2xl font-extrabold font-mono text-emerald-400">
                  {formatPct(detail.netSpreadPct)}
                </div>
                <div className="text-[11px] text-emerald-300/80">
                  {t('detail.per1k', {
                    profit: formatUsd(detail.netProfitUsd, true),
                    gross: formatPct(detail.grossSpreadPct),
                  })}
                </div>
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                {t('detail.updatedAt', { time: formatTimeHms(detail.updatedAtMs) })}
              </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-semibold">
                {t('detail.summary.buyPrice')}
              </div>
              <div className="mt-1 text-lg font-bold font-mono text-emerald-400">
                {formatPrice(detail.buyAsk)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">{buyLabel}</div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-semibold">
                {t('detail.summary.sellPrice')}
              </div>
              <div className="mt-1 text-lg font-bold font-mono text-rose-400">
                {formatPrice(detail.sellBid)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">{sellLabel}</div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-semibold">
                {t('detail.summary.effectiveLiquidity')}
              </div>
              <div className="mt-1 text-lg font-bold font-mono">{formatCompactUsd(minLiq)}</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {t('detail.summary.effectiveLiquiditySub')}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-semibold">
                {t('detail.summary.compatibleNetworks')}
              </div>
              <div className="mt-1 text-lg font-bold font-mono">
                {detail.compatibleNetworks.length}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {detail.compatibleNetworks.length > 0
                  ? detail.compatibleNetworks.join(', ')
                  : t('detail.summary.noCompatible')}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-semibold">
                {t('detail.summary.estProfit1k')}
              </div>
              <div
                className={`mt-1 text-lg font-bold font-mono ${
                  detail.netProfitUsd > 0 && detail.executable
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {formatUsd(detail.netProfitUsd, true)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {t('detail.summary.afterFees')}
              </div>
            </div>
          </div>
        </section>

        {detail.estimatedFees && (
          <div
            data-testid="estimated-fees-banner"
            role="status"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-300"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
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

        <ExchangeActionCards detail={detail} />

        <OrderBookPanel bids={combinedBids} asks={combinedAsks} />

        <DepthSpreadTable depth={detail.depth} />

        <NetProfitCalculator detail={detail} />
      </div>
    </AppShell>
  );
}
