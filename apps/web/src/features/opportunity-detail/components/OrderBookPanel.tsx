import { useTranslation } from 'react-i18next';
import type { OrderBookLevel } from '../../../shared/api/types.js';

interface OrderBookPanelProps {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

export function OrderBookPanel({ bids, asks }: OrderBookPanelProps) {
  const { t } = useTranslation();
  const topBids = bids.slice(0, 8);
  const topAsks = asks.slice(0, 8);

  const maxTotal = Math.max(
    1,
    ...topBids.map(([p, q]) => p * q),
    ...topAsks.map(([p, q]) => p * q),
  );

  return (
    <section
      aria-label={t('detail.orderbook.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider">
          {t('detail.orderbook.title')}
        </h2>
        <span className="text-xs text-[var(--text-muted)]">{t('detail.orderbook.subtitle')}</span>
      </div>

      {topBids.length === 0 && topAsks.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-4">{t('detail.orderbook.unavailable')}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <div className="text-[11px] font-bold uppercase text-emerald-400 mb-2">
              {t('detail.orderbook.bidsTitle')}
            </div>
            <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 border-b border-[var(--border-subtle)]">
              <span>{t('detail.orderbook.price')}</span>
              <span className="text-right">{t('detail.orderbook.qty')}</span>
              <span className="text-right">{t('detail.orderbook.total')}</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/40">
              {topBids.map(([price, qty], idx) => {
                const total = price * qty;
                const widthPct = Math.min(100, (total / maxTotal) * 100);
                return (
                  <div key={idx} className="relative grid grid-cols-3 py-1.5 px-1 font-mono">
                    <div
                      className="absolute inset-y-0 left-0 bg-emerald-500/12 pointer-events-none"
                      style={{ width: `${widthPct}%` }}
                    />
                    <span className="relative text-emerald-400">{price.toFixed(4)}</span>
                    <span className="relative text-right">{qty.toFixed(4)}</span>
                    <span className="relative text-right text-[var(--text-secondary)]">
                      {total.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase text-rose-400 mb-2">
              {t('detail.orderbook.asksTitle')}
            </div>
            <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 border-b border-[var(--border-subtle)]">
              <span>{t('detail.orderbook.price')}</span>
              <span className="text-right">{t('detail.orderbook.qty')}</span>
              <span className="text-right">{t('detail.orderbook.total')}</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/40">
              {topAsks.map(([price, qty], idx) => {
                const total = price * qty;
                const widthPct = Math.min(100, (total / maxTotal) * 100);
                return (
                  <div key={idx} className="relative grid grid-cols-3 py-1.5 px-1 font-mono">
                    <div
                      className="absolute inset-y-0 left-0 bg-rose-500/12 pointer-events-none"
                      style={{ width: `${widthPct}%` }}
                    />
                    <span className="relative text-rose-400">{price.toFixed(4)}</span>
                    <span className="relative text-right">{qty.toFixed(4)}</span>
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
