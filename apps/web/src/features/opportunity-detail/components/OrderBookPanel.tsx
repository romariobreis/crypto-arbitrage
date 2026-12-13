import { useTranslation } from 'react-i18next';
import type { OrderBookLevel } from '../../../shared/api/types.js';
import { formatPrice } from '../../../shared/utils/formatters.js';

interface OrderBookPanelProps {
  buyAsks: OrderBookLevel[];
  sellBids: OrderBookLevel[];
  buyExchangeLabel: string;
  sellExchangeLabel: string;
}

function formatQty(qty: number): string {
  return qty >= 1000 ? qty.toLocaleString('en-US', { maximumFractionDigits: 2 }) : qty.toFixed(4);
}

export function OrderBookPanel({
  buyAsks,
  sellBids,
  buyExchangeLabel,
  sellExchangeLabel,
}: OrderBookPanelProps) {
  const { t } = useTranslation();
  const topBuyAsks = buyAsks.slice(0, 8);
  const topSellBids = sellBids.slice(0, 8);

  const maxTotal = Math.max(
    1,
    ...topBuyAsks.map(([p, q]) => p * q),
    ...topSellBids.map(([p, q]) => p * q),
  );

  return (
    <section
      data-testid="orderbook-panel"
      aria-label={t('detail.orderbook.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider">
          {t('detail.orderbook.title')}
        </h2>
        <span className="text-xs text-[var(--text-muted)]">{t('detail.orderbook.subtitle')}</span>
      </div>

      {topBuyAsks.length === 0 && topSellBids.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-4">{t('detail.orderbook.unavailable')}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <div className="text-[11px] font-bold uppercase text-[var(--accent-emerald)] mb-2">
              {t('detail.orderbook.buyLegTitle', { exchange: buyExchangeLabel })}
            </div>
            <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 border-b border-[var(--border-subtle)]">
              <span>{t('detail.orderbook.price')}</span>
              <span className="text-right">{t('detail.orderbook.qty')}</span>
              <span className="text-right">{t('detail.orderbook.total')}</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/40">
              {topBuyAsks.map(([price, qty], idx) => {
                const total = price * qty;
                const widthPct = Math.min(100, (total / maxTotal) * 100);
                return (
                  <div
                    key={idx}
                    className="relative grid grid-cols-3 py-1.5 px-1 font-mono tabular-nums"
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-emerald-500/12 pointer-events-none"
                      style={{ width: `${widthPct}%` }}
                    />
                    <span className="relative text-[var(--accent-emerald)]">
                      {formatPrice(price)}
                    </span>
                    <span className="relative text-right">{formatQty(qty)}</span>
                    <span className="relative text-right text-[var(--text-secondary)]">
                      {total.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase text-[var(--accent-rose)] mb-2">
              {t('detail.orderbook.sellLegTitle', { exchange: sellExchangeLabel })}
            </div>
            <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 border-b border-[var(--border-subtle)]">
              <span>{t('detail.orderbook.price')}</span>
              <span className="text-right">{t('detail.orderbook.qty')}</span>
              <span className="text-right">{t('detail.orderbook.total')}</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/40">
              {topSellBids.map(([price, qty], idx) => {
                const total = price * qty;
                const widthPct = Math.min(100, (total / maxTotal) * 100);
                return (
                  <div
                    key={idx}
                    className="relative grid grid-cols-3 py-1.5 px-1 font-mono tabular-nums"
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-rose-500/12 pointer-events-none"
                      style={{ width: `${widthPct}%` }}
                    />
                    <span className="relative text-[var(--accent-rose)]">{formatPrice(price)}</span>
                    <span className="relative text-right">{formatQty(qty)}</span>
                    <span className="relative text-right text-[var(--text-secondary)]">
                      {total.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
