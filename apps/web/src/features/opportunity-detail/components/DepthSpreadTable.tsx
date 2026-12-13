import { useTranslation } from 'react-i18next';
import type { DepthBandResult } from '@arb/contracts';
import { formatPct, formatPrice } from '../../../shared/utils/formatters.js';

interface DepthSpreadTableProps {
  depth?: DepthBandResult[];
}

export function DepthSpreadTable({ depth }: DepthSpreadTableProps) {
  const { t } = useTranslation();

  return (
    <section
      data-testid="depth-spread-table"
      aria-label={t('detail.depth.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider">{t('detail.depth.title')}</h2>
        <span className="text-xs text-[var(--text-muted)]">{t('detail.depth.subtitle')}</span>
      </div>

      {!depth || depth.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-3">{t('detail.depth.unavailable')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[10px] uppercase text-[var(--text-muted)]">
                <th className="py-2 px-2">{t('detail.depth.band')}</th>
                <th className="py-2 px-2 text-right">{t('detail.depth.vwapBuy')}</th>
                <th className="py-2 px-2 text-right">{t('detail.depth.vwapSell')}</th>
                <th className="py-2 px-2 text-right">{t('detail.depth.effectiveSpread')}</th>
                <th className="py-2 px-2">{t('detail.depth.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]/50 font-mono tabular-nums">
              {depth.map((band) => {
                const isExhausted = band.bookExhaustedBuy || band.bookExhaustedSell;
                const statusText = isExhausted
                  ? t('detail.depth.exhausted')
                  : band.insufficientLiquidity
                    ? t('detail.depth.insufficient')
                    : t('detail.depth.sufficient');
                const statusColor =
                  isExhausted || band.insufficientLiquidity
                    ? 'text-[var(--accent-amber)]'
                    : 'text-[var(--accent-emerald)]';

                return (
                  <tr key={band.notional}>
                    <td className="py-2.5 px-2 font-bold">${band.notional / 1000}k</td>
                    <td className="py-2.5 px-2 text-right">{formatPrice(band.vwapBuy)}</td>
                    <td className="py-2.5 px-2 text-right">{formatPrice(band.vwapSell)}</td>
                    <td
                      className={`py-2.5 px-2 text-right font-bold ${
                        band.effectiveSpread > 0
                          ? 'text-[var(--accent-emerald)]'
                          : 'text-[var(--accent-rose)]'
                      }`}
                    >
                      {formatPct(band.effectiveSpread)}
                    </td>
                    <td className={`py-2.5 px-2 font-sans font-medium ${statusColor}`}>
                      {statusText}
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
