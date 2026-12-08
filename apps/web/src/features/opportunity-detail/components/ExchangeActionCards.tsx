import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ExternalLink } from 'lucide-react';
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

const ALLOWED_EXCHANGE_DOMAINS = [
  'binance.com',
  'okx.com',
  'bybit.com',
  'gate.io',
  'coinbase.com',
  'bitget.com',
  'kraken.com',
  'kucoin.com',
  'mexc.com',
  'crypto.com',
] as const;

function safeExternalUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    const hostname = parsed.hostname.toLowerCase();
    const isAllowed = ALLOWED_EXCHANGE_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
    return isAllowed ? parsed.toString() : null;
  } catch {
    return null;
  }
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
  const isViable = detail.executable && detail.netProfitUsd > 0;
  const safeBuyUrl = safeExternalUrl(detail.buyExchangeUrl);
  const safeSellUrl = safeExternalUrl(detail.sellExchangeUrl);

  return (
    <section className="space-y-3">
      {!isViable && (
        <div
          data-testid="execution-warning"
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-[var(--accent-amber)]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{t('detail.executionWarning')}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-emerald-500/30 bg-[var(--bg-card)] p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5 mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-emerald)] flex items-center gap-1.5">
                <ArrowDownLeft className="w-4 h-4" />
                {t('detail.exchanges.buyTitle', { exchange: buyLabel })}
              </h2>
            </div>

            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-xs font-semibold text-[var(--text-secondary)]">{buyLabel}</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[var(--accent-emerald)]">
                  {formatPrice(detail.buyAsk)}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-500/15 text-[var(--accent-emerald)] border border-emerald-500/30">
                ASK
              </span>
            </div>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.tradeFee')}</dt>
                <dd className="font-mono font-semibold tabular-nums">{buyTradeFeePct}%</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.withdrawFee')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {recBuyNet
                    ? `~${formatUsd(withdrawFeeUsd)}`
                    : `~${formatUsd(withdrawFeeUsd)} ${t('detail.exchanges.estimatedSuffix')}`}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.minWithdraw')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {recBuyNet ? `${recBuyNet.minWithdraw} ${base}` : '—'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">
                  {t('detail.exchanges.availableVolume')}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {formatCompactUsd(detail.liquidityBuyUsd)}
                </dd>
              </div>
            </dl>
          </div>

          {safeBuyUrl ? (
            <a
              href={safeBuyUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="open-buy-exchange"
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t('detail.exchanges.openExchange', { exchange: buyLabel })}
            </a>
          ) : (
            <button
              type="button"
              disabled
              data-testid="open-buy-exchange"
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600/40 text-white/60 font-bold text-xs py-2.5 cursor-not-allowed"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t('detail.exchanges.openExchange', { exchange: buyLabel })}
            </button>
          )}
        </div>

        <div className="rounded-xl border border-rose-500/30 bg-[var(--bg-card)] p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5 mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-rose)] flex items-center gap-1.5">
                <ArrowUpRight className="w-4 h-4" />
                {t('detail.exchanges.sellTitle', { exchange: sellLabel })}
              </h2>
            </div>

            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-xs font-semibold text-[var(--text-secondary)]">
                  {sellLabel}
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[var(--accent-rose)]">
                  {formatPrice(detail.sellBid)}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-500/15 text-[var(--accent-rose)] border border-rose-500/30">
                BID
              </span>
            </div>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.tradeFee')}</dt>
                <dd className="font-mono font-semibold tabular-nums">{sellTradeFeePct}%</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.depositFee')}</dt>
                <dd className="font-mono font-semibold text-[var(--accent-emerald)]">
                  {t('detail.exchanges.free')}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">{t('detail.exchanges.minWithdraw')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {recSellNet ? `${recSellNet.minWithdraw} ${base}` : '—'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">
                  {t('detail.exchanges.availableVolume')}
                </dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {formatCompactUsd(detail.liquiditySellUsd)}
                </dd>
              </div>
            </dl>
          </div>

          {safeSellUrl ? (
            <a
              href={safeSellUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="open-sell-exchange"
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs py-2.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t('detail.exchanges.openExchange', { exchange: sellLabel })}
            </a>
          ) : (
            <button
              type="button"
              disabled
              data-testid="open-sell-exchange"
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600/40 text-white/60 font-bold text-xs py-2.5 cursor-not-allowed"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t('detail.exchanges.openExchange', { exchange: sellLabel })}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
