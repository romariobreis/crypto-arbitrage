import { useTranslation } from 'react-i18next';
import type { ExchangeMetadataSnapshot, InfeasibleReason } from '@arb/contracts';
import { Zap } from 'lucide-react';

interface CompatibleNetworksCardProps {
  coin: string;
  compatibleNetworks: string[];
  recommendedNetwork: string | null;
  infeasibleReason: InfeasibleReason | null;
  buyExchangeMeta: ExchangeMetadataSnapshot | null;
}

export function CompatibleNetworksCard({
  coin,
  compatibleNetworks,
  recommendedNetwork,
  infeasibleReason,
  buyExchangeMeta,
}: CompatibleNetworksCardProps) {
  const { t } = useTranslation();

  return (
    <section
      data-testid="compatible-networks-card"
      aria-label={t('detail.networks.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <Zap className="w-3.5 h-3.5 text-[var(--accent-amber)]" />
          {t('detail.networks.title')}
        </h2>
        <span className="text-xs text-[var(--text-muted)]">{t('detail.networks.subtitle')}</span>
      </div>
      <p className="text-xs text-[var(--text-muted)] mb-3">{t('detail.networks.description')}</p>

      {compatibleNetworks.length === 0 ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-[var(--accent-rose)]">
          <div className="font-semibold">{t('detail.networks.noneTitle')}</div>
          {infeasibleReason && (
            <div className="mt-0.5">
              {t('detail.networks.noneReason', {
                reason: t(`detail.infeasibleReasons.${infeasibleReason}`),
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {compatibleNetworks.map((net) => {
            const isRecommended = net === recommendedNetwork;
            const metaNet = buyExchangeMeta?.networks.find((n) => n.network === net);

            return (
              <div
                key={net}
                className={`rounded-lg border p-3 ${
                  isRecommended
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="font-bold text-xs">{net}</span>
                  {isRecommended && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500 text-slate-950">
                      {t('detail.networks.recommended')}
                    </span>
                  )}
                </div>
                {metaNet && (
                  <div className="mt-1 text-[11px] text-[var(--text-muted)] font-mono">
                    {t('detail.networks.withdrawFee', {
                      fee: metaNet.withdrawFee,
                      coin,
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
