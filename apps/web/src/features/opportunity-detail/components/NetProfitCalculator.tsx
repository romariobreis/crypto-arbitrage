import { useEffect, useMemo, useRef, useState } from 'react';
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

interface ServerSimulationState {
  opportunityId: string;
  investmentUsd: number;
  result: SimulateProfitResponse;
}

const PRESETS = [100, 500, 1000, 5000, 10000, 25000];

export function NetProfitCalculator({ detail }: NetProfitCalculatorProps) {
  const { t } = useTranslation();
  const [rawInput, setRawInput] = useState<string>('1000');
  const [serverResult, setServerResult] = useState<ServerSimulationState | null>(null);
  const serverResultRef = useRef<ServerSimulationState | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);

  const [base] = detail.pair.split('-');
  const parsedAmount = Number(rawInput);
  const isValidAmount =
    rawInput.trim() !== '' && Number.isFinite(parsedAmount) && parsedAmount >= 10;

  useEffect(() => {
    if (!isValidAmount) {
      setIsSimulating(false);
      return;
    }
    const prev = serverResultRef.current;
    const matchesCurrent =
      prev !== null && prev.opportunityId === detail.id && prev.investmentUsd === parsedAmount;
    if (!matchesCurrent) {
      setIsSimulating(true);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      void apiClient
        .simulateProfit(detail.id, parsedAmount, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            const nextState: ServerSimulationState = {
              opportunityId: res.opportunityId,
              investmentUsd: res.investmentUsd,
              result: res,
            };
            serverResultRef.current = nextState;
            setServerResult(nextState);
            setIsSimulating(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            serverResultRef.current = null;
            setServerResult(null);
            setIsSimulating(false);
          }
        });
    }, 250);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [detail.id, detail.updatedAtMs, parsedAmount, isValidAmount]);

  const localResult = useMemo<SimulateProfitResponse>(() => {
    const safeInvestment =
      rawInput.trim() !== '' && Number.isFinite(parsedAmount) && parsedAmount > 0
        ? parsedAmount
        : 0;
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
  }, [detail, parsedAmount, rawInput]);

  const serverMatches =
    serverResult !== null &&
    serverResult.opportunityId === detail.id &&
    serverResult.investmentUsd === parsedAmount &&
    isValidAmount;

  const hasPreviousServer = serverResult !== null && serverResult.opportunityId === detail.id;
  const isOffline = !isSimulating && !serverMatches;
  const activeResult = serverMatches
    ? serverResult.result
    : isSimulating && hasPreviousServer
      ? serverResult.result
      : localResult;
  const isViable = serverMatches && activeResult.executable && activeResult.netProfitUsd > 0;
  const offlineWarningText = t('detail.calculator.offlineWarning');

  return (
    <section
      aria-label={t('detail.calculator.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <Calculator className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
          {t('detail.calculator.title')}
        </h2>
        <div className="flex items-center gap-2">
          <span
            data-testid="calculator-mode-badge"
            className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
              isSimulating
                ? 'border-[var(--accent-indigo)]/40 bg-[var(--accent-indigo)]/10 text-[var(--accent-indigo)]'
                : isOffline
                  ? 'border-amber-500/30 bg-amber-500/10 text-[var(--accent-amber)]'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-[var(--accent-emerald)]'
            }`}
          >
            {isSimulating
              ? t('detail.calculator.simulating')
              : isOffline
                ? t('detail.calculator.offlineEstimate')
                : t('detail.calculator.serverVwap')}
          </span>
          <span className="text-xs text-[var(--text-muted)]">
            {t('detail.calculator.subtitle')}
          </span>
        </div>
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
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-7 pr-14 py-2.5 text-lg font-mono tabular-nums font-bold text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)]">
              USDT
            </span>
          </div>

          {!isValidAmount && (
            <p
              data-testid="calculator-validation-hint"
              className="mt-1.5 text-xs text-[var(--accent-amber)]"
            >
              {t('detail.calculator.minInvestmentHint')}
            </p>
          )}

          <div className="mt-2.5 grid grid-cols-6 gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                data-testid={`calculator-preset-${preset}`}
                onClick={() => setRawInput(String(preset))}
                className={`py-1.5 rounded-lg border text-xs font-mono tabular-nums font-medium transition cursor-pointer ${
                  parsedAmount === preset && rawInput.trim() !== ''
                    ? 'border-[var(--accent-indigo)] bg-[var(--bg-elevated)] text-[var(--accent-indigo)]'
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
            isSimulating
              ? 'border-[var(--accent-indigo)]/40 bg-[var(--accent-indigo)]/10'
              : isOffline
                ? 'border-amber-500/40 bg-amber-500/10'
                : isViable
                  ? 'border-emerald-500/40 bg-emerald-500/10'
                  : 'border-rose-500/40 bg-rose-500/10'
          }`}
        >
          <div
            className={`text-[11px] font-bold uppercase tracking-wider ${
              isSimulating
                ? 'text-[var(--accent-indigo)]'
                : isOffline
                  ? 'text-[var(--accent-amber)]'
                  : isViable
                    ? 'text-[var(--accent-emerald)]'
                    : 'text-[var(--accent-rose)]'
            }`}
          >
            {isSimulating
              ? t('detail.calculator.simulating')
              : isOffline
                ? t('detail.calculator.offlineEstimate')
                : isViable
                  ? t('detail.calculator.viable')
                  : t('detail.calculator.infeasible')}
          </div>
          <div
            data-testid="calculator-net-pct"
            className={`mt-1 text-3xl font-extrabold font-mono tabular-nums ${
              isSimulating
                ? 'text-[var(--accent-indigo)]'
                : isOffline
                  ? 'text-[var(--accent-amber)]'
                  : isViable
                    ? 'text-[var(--accent-emerald)]'
                    : 'text-[var(--accent-rose)]'
            }`}
          >
            {formatPct(activeResult.netProfitPct)}
          </div>
          <div
            data-testid="calculator-net-usd"
            className="mt-1 text-xs font-mono tabular-nums text-[var(--text-secondary)]"
          >
            {t('detail.calculator.netProfitLabel', {
              value: formatUsd(activeResult.netProfitUsd, true),
            })}
          </div>
          {isOffline && (
            <p className="mt-1.5 text-[11px] text-[var(--accent-amber)]">{offlineWarningText}</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs border-t border-[var(--border-subtle)] pt-3">
        <div className="space-y-2">
          <div className="font-bold uppercase text-[11px] text-[var(--text-muted)]">
            {t('detail.calculator.buySide')}
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.cryptoQty')}</span>
            <span className="font-mono font-semibold tabular-nums">
              {activeResult.buyQty.toFixed(6)} {base}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.buyFee')}</span>
            <span className="font-mono tabular-nums text-[var(--accent-rose)]">
              -{formatUsd(activeResult.buyFeeUsd)}
            </span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.totalCost')}</span>
            <span className="font-mono tabular-nums">{formatUsd(activeResult.investmentUsd)}</span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="font-bold uppercase text-[11px] text-[var(--text-muted)]">
            {t('detail.calculator.sellSide')}
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellValue')}</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatUsd(activeResult.sellTotalUsd)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellFee')}</span>
            <span className="font-mono tabular-nums text-[var(--accent-rose)]">
              -{formatUsd(activeResult.sellFeeUsd)}
            </span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.netSale')}</span>
            <span className="font-mono tabular-nums">
              {formatUsd(activeResult.sellTotalUsd - activeResult.sellFeeUsd)}
            </span>
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5 text-xs">
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.grossProfit')}</span>
          <span className="font-mono font-semibold tabular-nums">
            {formatUsd(activeResult.grossProfitUsd, true)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.tradeFees')}</span>
          <span className="font-mono tabular-nums text-[var(--accent-rose)]">
            -{formatUsd(activeResult.buyFeeUsd + activeResult.sellFeeUsd)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">
            {t('detail.calculator.onChainWithdraw', {
              network: detail.recommendedNetwork ?? '—',
            })}
          </span>
          <span className="font-mono tabular-nums text-[var(--accent-rose)]">
            -{formatUsd(activeResult.withdrawFeeUsd)}
          </span>
        </div>
        <div className="flex justify-between border-t border-[var(--border-subtle)] pt-2 text-sm font-bold">
          <span>{t('detail.calculator.finalNetProfit')}</span>
          <span
            className={`font-mono tabular-nums ${
              isSimulating
                ? 'text-[var(--accent-indigo)]'
                : isOffline
                  ? 'text-[var(--accent-amber)]'
                  : isViable
                    ? 'text-[var(--accent-emerald)]'
                    : 'text-[var(--accent-rose)]'
            }`}
          >
            {formatUsd(activeResult.netProfitUsd, true)} ({formatPct(activeResult.netProfitPct)})
          </span>
        </div>
      </div>
    </section>
  );
}
