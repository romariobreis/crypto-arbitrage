import { useTranslation } from 'react-i18next';
import { ArrowDownLeft, ArrowUpRight, ExternalLink } from 'lucide-react';
import type { OpportunityDetailResponse } from '../../../shared/api/types.js';
import {
  EXCHANGE_LABELS,
  formatCompactUsd,
  formatPrice,
  formatUsd,
} from '../../../shared/utils/formatters.js';

interface ExchangeActionCardsProps {
  detail: OpportunityDetailResponse;
}

export function ExchangeActionCards({ detail }: ExchangeActionCardsProps) {
  const { t } = useTranslation();
  const [base] = detail.pair.split('-');

  const buyLabel = EXCHANGE_LABELS[detail.buyExchange];
  const sellLabel = EXCHANGE_LABELS[detail.sellExchange];

  const buyTradeFeePct = ((detail.buyExchangeMeta?.takerFeeRate ?? 0.001) * 100).toFixed(2);
  const sellTradeFeePct = ((detail.sellExchangeMeta?.takerFeeRate ?? 0.001) * 100).toFixed(2);

  const recBuyNet = detail.recommendedNetwork
    ? detail.buyExchangeMeta?.networks.find((n) => n.network === detail.recommendedNetwork)
    : undefined;
  const recSellNet = detail.recommendedNetwork
    ? detail.sellExchangeMeta?.networks.find((n) => n.network === detail.recommendedNetwork)
    : undefined;

  const withdrawFeeUsd = recBuyNet ? recBuyNet.withdrawFee * detail.buyAsk : 5.0;

  return (
    <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="rounded-xl border border-emerald-500/30 bg-[var(--bg-card)] p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5 mb-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <ArrowDownLeft className="w-4 h-4" />
              {t('detail.exchanges.buyTitle', { exchange: buyLabel })}
            </h2>
          </div>

          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs font-semibold text-[var(--text-secondary)]">{buyLabel}</div>
              <div className="text-2xl font-bold font-mono text-emerald-400">
                {formatPrice(detail.buyAsk)}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              ASK
            </span>
          </div>

          <dl className="space-y-2 text-xs">
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.tradeFee')}</dt>
              <dd className="font-mono font-semibold">{buyTradeFeePct}%</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.withdrawFee')}</dt>
              <dd className="font-mono font-semibold">~{formatUsd(withdrawFeeUsd)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.minWithdraw')}</dt>
              <dd className="font-mono font-semibold">
                {recBuyNet ? `${recBuyNet.minWithdraw} ${base}` : '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.availableVolume')}</dt>
              <dd className="font-mono font-semibold">
                {formatCompactUsd(detail.liquidityBuyUsd)}
              </dd>
            </div>
          </dl>
        </div>

        <a
          href={detail.buyExchangeUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-buy-exchange"
          className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs py-2.5 transition"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {t('detail.exchanges.openExchange', { exchange: buyLabel })}
        </a>
      </div>

      <div className="rounded-xl border border-rose-500/30 bg-[var(--bg-card)] p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5 mb-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
              <ArrowUpRight className="w-4 h-4" />
              {t('detail.exchanges.sellTitle', { exchange: sellLabel })}
            </h2>
          </div>

          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs font-semibold text-[var(--text-secondary)]">{sellLabel}</div>
              <div className="text-2xl font-bold font-mono text-rose-400">
                {formatPrice(detail.sellBid)}
              </div>
            </div>
            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
              BID
            </span>
          </div>

          <dl className="space-y-2 text-xs">
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.tradeFee')}</dt>
              <dd className="font-mono font-semibold">{sellTradeFeePct}%</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.depositFee')}</dt>
              <dd className="font-mono font-semibold text-emerald-400">
                {t('detail.exchanges.free')}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.minWithdraw')}</dt>
              <dd className="font-mono font-semibold">
                {recSellNet ? `${recSellNet.minWithdraw} ${base}` : '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">{t('detail.exchanges.availableVolume')}</dt>
              <dd className="font-mono font-semibold">
                {formatCompactUsd(detail.liquiditySellUsd)}
              </dd>
            </div>
          </dl>
        </div>

        <a
          href={detail.sellExchangeUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-sell-exchange"
          className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs py-2.5 transition"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {t('detail.exchanges.openExchange', { exchange: sellLabel })}
        </a>
      </div>
    </section>
  );
}
