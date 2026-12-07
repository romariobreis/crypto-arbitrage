import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calculator } from 'lucide-react';
import { apiClient } from '../../../shared/api/client.js';
import type {
  OpportunityDetailResponse,
  SimulateProfitResponse,
} from '../../../shared/api/types.js';
import { formatPct, formatUsd } from '../../../shared/utils/formatters.js';

interface NetProfitCalculatorProps {
  detail: OpportunityDetailResponse;
}

const PRESETS = [100, 500, 1000, 5000, 10000, 25000];

export function NetProfitCalculator({ detail }: NetProfitCalculatorProps) {
  const { t } = useTranslation();
  const [investmentUsd, setInvestmentUsd] = useState<number>(1000);
  const [serverResult, setServerResult] = useState<SimulateProfitResponse | null>(null);

  const [base] = detail.pair.split('-');

  useEffect(() => {
    if (!Number.isFinite(investmentUsd) || investmentUsd < 10) return;
    let active = true;
    const timer = setTimeout(() => {
      void apiClient
        .simulateProfit(detail.id, investmentUsd)
        .then((res) => {
          if (active) setServerResult(res);
        })
        .catch(() => {
          // Local calculation remains available as fallback
        });
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [detail.id, investmentUsd]);

  const localResult = useMemo<SimulateProfitResponse>(() => {
    const safeInvestment = Number.isFinite(investmentUsd) && investmentUsd > 0 ? investmentUsd : 0;
    const buyRate = detail.buyExchangeMeta?.takerFeeRate ?? 0.001;
    const sellRate = detail.sellExchangeMeta?.takerFeeRate ?? 0.001;

    const buyQty = detail.buyAsk > 0 ? safeInvestment / detail.buyAsk : 0;
    const buyFeeUsd = safeInvestment * buyRate;
    const sellTotalUsd = buyQty * detail.sellBid;
    const sellFeeUsd = sellTotalUsd * sellRate;
    const grossProfitUsd = sellTotalUsd - safeInvestment;

    const recNet = detail.recommendedNetwork
      ? detail.buyExchangeMeta?.networks.find((n) => n.network === detail.recommendedNetwork)
      : undefined;
    const withdrawFeeUsd = recNet ? recNet.withdrawFee * detail.buyAsk : 5.0;
    const netProfitUsd = grossProfitUsd - buyFeeUsd - sellFeeUsd - withdrawFeeUsd;
    const netProfitPct = safeInvestment > 0 ? (netProfitUsd / safeInvestment) * 100 : 0;

    return {
      opportunityId: detail.id,
      investmentUsd: safeInvestment,
      buyQty,
      buyFeeUsd,
      sellTotalUsd,
      sellFeeUsd,
      withdrawFeeUsd,
      grossProfitUsd,
      netProfitUsd,
      netProfitPct,
      executable: detail.executable,
      infeasibleReason: detail.infeasibleReason,
      estimatedFees: detail.estimatedFees,
    };
  }, [detail, investmentUsd]);

  const activeResult =
    serverResult && serverResult.investmentUsd === investmentUsd ? serverResult : localResult;
  const isViable = activeResult.executable && activeResult.netProfitUsd > 0;

  return (
    <section
      aria-label={t('detail.calculator.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <Calculator className="w-3.5 h-3.5 text-indigo-400" />
          {t('detail.calculator.title')}
        </h2>
        <span className="text-xs text-[var(--text-muted)]">{t('detail.calculator.subtitle')}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="calc-investment"
            className="block text-[11px] font-semibold uppercase text-[var(--text-muted)] mb-1.5"
          >
            {t('detail.calculator.investmentLabel')}
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">
              $
            </span>
            <input
              id="calc-investment"
              data-testid="calculator-input"
              type="number"
              min={10}
              max={10000000}
              value={investmentUsd}
              onChange={(e) => setInvestmentUsd(Number(e.target.value))}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-7 pr-14 py-2.5 text-lg font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)]">
              USDT
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-6 gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                data-testid={`calculator-preset-${preset}`}
                onClick={() => setInvestmentUsd(preset)}
                className={`py-1.5 rounded-lg border text-xs font-mono font-medium transition cursor-pointer ${
                  investmentUsd === preset
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {preset >= 1000 ? `${preset / 1000}k` : preset}
              </button>
            ))}
          </div>
        </div>

        <div
          data-testid="calculator-status-card"
          className={`rounded-xl border p-4 flex flex-col items-center justify-center text-center ${
            isViable
              ? 'border-emerald-500/40 bg-emerald-500/10'
              : 'border-rose-500/40 bg-rose-500/10'
          }`}
        >
          <div
            className={`text-[11px] font-bold uppercase tracking-wider ${
              isViable ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {isViable ? t('detail.calculator.viable') : t('detail.calculator.infeasible')}
          </div>
          <div
            data-testid="calculator-net-pct"
            className={`mt-1 text-3xl font-extrabold font-mono ${
              isViable ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatPct(activeResult.netProfitPct)}
          </div>
          <div
            data-testid="calculator-net-usd"
            className="mt-1 text-xs font-mono text-[var(--text-secondary)]"
          >
            {t('detail.calculator.netProfitLabel', {
              value: formatUsd(activeResult.netProfitUsd, true),
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
          <div className="font-bold uppercase text-[11px] text-[var(--text-muted)]">
            {t('detail.calculator.buySide')}
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.cryptoQty')}</span>
            <span className="font-mono font-semibold">
              {activeResult.buyQty.toFixed(6)} {base}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.buyFee')}</span>
            <span className="font-mono text-rose-400">-{formatUsd(activeResult.buyFeeUsd)}</span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.totalCost')}</span>
            <span className="font-mono">{formatUsd(activeResult.investmentUsd)}</span>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
          <div className="font-bold uppercase text-[11px] text-[var(--text-muted)]">
            {t('detail.calculator.sellSide')}
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellValue')}</span>
            <span className="font-mono font-semibold">{formatUsd(activeResult.sellTotalUsd)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellFee')}</span>
            <span className="font-mono text-rose-400">-{formatUsd(activeResult.sellFeeUsd)}</span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.netSale')}</span>
            <span className="font-mono">
              {formatUsd(activeResult.sellTotalUsd - activeResult.sellFeeUsd)}
            </span>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1.5 text-xs">
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.grossProfit')}</span>
          <span className="font-mono font-semibold">
            {formatUsd(activeResult.grossProfitUsd, true)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.tradeFees')}</span>
          <span className="font-mono text-rose-400">
            -{formatUsd(activeResult.buyFeeUsd + activeResult.sellFeeUsd)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">
            {t('detail.calculator.onChainWithdraw', {
              network: detail.recommendedNetwork ?? '—',
            })}
          </span>
          <span className="font-mono text-rose-400">-{formatUsd(activeResult.withdrawFeeUsd)}</span>
        </div>
        <div className="flex justify-between border-t border-[var(--border-subtle)] pt-2 text-sm font-bold">
          <span>{t('detail.calculator.finalNetProfit')}</span>
          <span className={`font-mono ${isViable ? 'text-emerald-400' : 'text-rose-400'}`}>
            {formatUsd(activeResult.netProfitUsd, true)} ({formatPct(activeResult.netProfitPct)})
          </span>
        </div>
      </div>
    </section>
  );
}
