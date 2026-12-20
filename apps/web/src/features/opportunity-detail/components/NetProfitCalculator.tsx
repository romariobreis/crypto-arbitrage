import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Calculator } from 'lucide-react';
import { ApiError, apiClient } from '../../../shared/api/client.js';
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

type CalculatorMode = 'invalid' | 'expired' | 'simulating' | 'offline' | 'viable' | 'infeasible';

const MODE_BADGE_CLASS: Record<CalculatorMode, string> = {
  invalid:
    'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] text-[10px]',
  expired: 'border-rose-500/30 bg-rose-500/10 text-[var(--accent-rose)] text-xs',
  simulating:
    'border-[var(--accent-indigo)]/40 bg-[var(--accent-indigo)]/10 text-[var(--accent-indigo)] text-[10px]',
  offline: 'border-amber-500/30 bg-amber-500/10 text-[var(--accent-amber)] text-[10px]',
  viable: 'border-emerald-500/30 bg-emerald-500/10 text-[var(--accent-emerald)] text-[10px]',
  infeasible: 'border-emerald-500/30 bg-emerald-500/10 text-[var(--accent-emerald)] text-[10px]',
};

const MODE_CARD_CLASS: Record<CalculatorMode, string> = {
  invalid: 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]',
  expired: 'border-rose-500/40 bg-rose-500/10',
  simulating: 'border-[var(--accent-indigo)]/40 bg-[var(--accent-indigo)]/10',
  offline: 'border-amber-500/40 bg-amber-500/10',
  viable: 'border-emerald-500/40 bg-emerald-500/10',
  infeasible: 'border-rose-500/40 bg-rose-500/10',
};

const MODE_TEXT_CLASS: Record<CalculatorMode, string> = {
  invalid: 'text-[var(--text-muted)]',
  expired: 'text-[var(--accent-rose)]',
  simulating: 'text-[var(--accent-indigo)]',
  offline: 'text-[var(--accent-amber)]',
  viable: 'text-[var(--accent-emerald)]',
  infeasible: 'text-[var(--accent-rose)]',
};

const MODE_STATUS_LABEL_SIZE: Record<CalculatorMode, string> = {
  invalid: 'text-[11px]',
  expired: 'text-xs',
  simulating: 'text-[11px]',
  offline: 'text-[11px]',
  viable: 'text-[11px]',
  infeasible: 'text-[11px]',
};

const PRESETS = [100, 500, 1000, 5000, 10000, 25000];

const SIMULATION_NUMERIC_FIELDS = [
  'investmentUsd',
  'buyQty',
  'buyFeeUsd',
  'sellTotalUsd',
  'sellFeeUsd',
  'withdrawFeeUsd',
  'grossProfitUsd',
  'netProfitUsd',
  'netProfitPct',
] as const;

function isValidSimulationResponse(data: unknown): data is SimulateProfitResponse {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  if (typeof record.opportunityId !== 'string') return false;
  if (typeof record.executable !== 'boolean') return false;
  for (const field of SIMULATION_NUMERIC_FIELDS) {
    if (typeof record[field] !== 'number' || !Number.isFinite(record[field])) {
      return false;
    }
  }
  return true;
}

export function NetProfitCalculator({ detail }: NetProfitCalculatorProps) {
  const { t } = useTranslation();
  const [rawInput, setRawInput] = useState<string>('1000');
  const [serverResult, setServerResult] = useState<ServerSimulationState | null>(null);
  const serverResultRef = useRef<ServerSimulationState | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [expiredKey, setExpiredKey] = useState<string | null>(null);

  const [base] = detail.pair.split('-');
  const parsedAmount = Number(rawInput);
  const isValidAmount =
    rawInput.trim() !== '' && Number.isFinite(parsedAmount) && parsedAmount >= 10;
  const currentKey = isValidAmount ? `${detail.id}:${parsedAmount}` : null;

  useEffect(() => {
    if (!isValidAmount || currentKey === null) {
      return;
    }
    const prev = serverResultRef.current;
    const matchesCurrent =
      prev !== null && prev.opportunityId === detail.id && prev.investmentUsd === parsedAmount;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      void apiClient
        .simulateProfit(detail.id, parsedAmount, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          if (!isValidSimulationResponse(res)) {
            throw new Error('Invalid simulation response');
          }
          if (res.opportunityId !== detail.id || res.investmentUsd !== parsedAmount) {
            throw new Error('Mismatched simulation response');
          }
          const nextState: ServerSimulationState = {
            opportunityId: res.opportunityId,
            investmentUsd: res.investmentUsd,
            result: res,
          };
          serverResultRef.current = nextState;
          setFailedKey(null);
          setExpiredKey(null);
          setServerResult(nextState);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          if (err instanceof ApiError && err.status === 404) {
            setExpiredKey(currentKey);
            setFailedKey(null);
            serverResultRef.current = null;
            setServerResult(null);
            return;
          }
          if (matchesCurrent) {
            return;
          }
          setFailedKey(currentKey);
          if (serverResultRef.current?.opportunityId !== detail.id) {
            serverResultRef.current = null;
            setServerResult(null);
          }
        });
    }, 250);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [detail.id, detail.updatedAtMs, parsedAmount, isValidAmount, currentKey]);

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

  const isExpired = isValidAmount && expiredKey === currentKey;
  const isSimulating = isValidAmount && !isExpired && !serverMatches && failedKey !== currentKey;
  const isOffline = isValidAmount && !isExpired && !serverMatches && failedKey === currentKey;
  const hasPreviousServer = serverResult !== null && serverResult.opportunityId === detail.id;
  const activeResult = serverMatches
    ? serverResult.result
    : isSimulating && hasPreviousServer
      ? serverResult.result
      : localResult;
  const isViable = serverMatches && activeResult.executable && activeResult.netProfitUsd > 0;
  const mode: CalculatorMode = !isValidAmount
    ? 'invalid'
    : isExpired
      ? 'expired'
      : isSimulating
        ? 'simulating'
        : isOffline
          ? 'offline'
          : isViable
            ? 'viable'
            : 'infeasible';
  const offlineWarningText = t('detail.calculator.offlineWarning');
  const expiredWarningText = t('detail.calculator.expiredWarning');
  const badgeTextMap: Record<CalculatorMode, string> = {
    invalid: '—',
    expired: t('detail.calculator.expired'),
    simulating: t('detail.calculator.simulating'),
    offline: t('detail.calculator.offlineEstimate'),
    viable: t('detail.calculator.serverVwap'),
    infeasible: t('detail.calculator.serverVwap'),
  };
  const statusTitleMap: Record<CalculatorMode, string> = {
    invalid: '—',
    expired: t('detail.calculator.expired'),
    simulating: t('detail.calculator.simulating'),
    offline: t('detail.calculator.offlineEstimate'),
    viable: t('detail.calculator.viable'),
    infeasible: t('detail.calculator.infeasible'),
  };
  const statusAnnouncementMap: Record<CalculatorMode, string> = {
    invalid: t('detail.calculator.minInvestmentHint'),
    expired: `${t('detail.calculator.expired')}. ${expiredWarningText}`,
    simulating: t('detail.calculator.simulating'),
    offline: `${t('detail.calculator.offlineEstimate')} ${formatPct(activeResult.netProfitPct)} (${formatUsd(activeResult.netProfitUsd, true)})`,
    viable: `${t('detail.calculator.viable')} ${formatPct(activeResult.netProfitPct)} (${formatUsd(activeResult.netProfitUsd, true)})`,
    infeasible: `${t('detail.calculator.infeasible')} ${formatPct(activeResult.netProfitPct)} (${formatUsd(activeResult.netProfitUsd, true)})`,
  };
  const statusAnnouncement = statusAnnouncementMap[mode];

  return (
    <section
      aria-label={t('detail.calculator.title')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-4"
    >
      <div role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <Calculator className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
          {t('detail.calculator.title')}
        </h2>
        <div className="flex items-center gap-2">
          <span
            data-testid="calculator-mode-badge"
            className={`px-2 py-0.5 rounded font-semibold border ${MODE_BADGE_CLASS[mode]}`}
          >
            {badgeTextMap[mode]}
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
              aria-invalid={!isValidAmount}
              aria-describedby={isValidAmount ? undefined : 'calculator-amount-error'}
              onChange={(e) => setRawInput(e.target.value)}
              className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--bg-input)] pl-7 pr-14 py-2.5 text-lg font-mono tabular-nums font-bold text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)]">
              USDT
            </span>
          </div>

          {!isValidAmount && (
            <p
              id="calculator-amount-error"
              data-testid="calculator-validation-hint"
              className="mt-1.5 text-xs text-[var(--accent-amber)]"
            >
              {t('detail.calculator.minInvestmentHint')}
            </p>
          )}

          <div className="mt-2.5 grid grid-cols-6 gap-1.5">
            {PRESETS.map((preset) => {
              const isSelected = parsedAmount === preset && rawInput.trim() !== '';
              return (
                <button
                  key={preset}
                  type="button"
                  data-testid={`calculator-preset-${preset}`}
                  aria-pressed={isSelected}
                  onClick={() => setRawInput(String(preset))}
                  className={`py-1.5 rounded-lg border text-xs font-mono tabular-nums transition cursor-pointer ${
                    isSelected
                      ? 'border-[var(--accent-indigo)] bg-[var(--bg-elevated)] text-[var(--accent-indigo)] font-bold ring-1 ring-[var(--accent-indigo)]'
                      : 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset >= 1000 ? `${preset / 1000}k` : preset}
                </button>
              );
            })}
          </div>
        </div>

        <div
          data-testid="calculator-status-card"
          className={`rounded-xl border p-4 flex flex-col items-center justify-center text-center ${MODE_CARD_CLASS[mode]}`}
        >
          <div
            className={`${MODE_STATUS_LABEL_SIZE[mode]} font-bold uppercase tracking-wider ${MODE_TEXT_CLASS[mode]}`}
          >
            {statusTitleMap[mode]}
          </div>
          <div
            data-testid="calculator-net-pct"
            className={`mt-1 text-3xl font-extrabold font-mono tabular-nums ${MODE_TEXT_CLASS[mode]}`}
          >
            {isExpired ? '—' : formatPct(activeResult.netProfitPct)}
          </div>
          <div
            data-testid="calculator-net-usd"
            className="mt-1 text-xs font-mono tabular-nums text-[var(--text-secondary)]"
          >
            {t('detail.calculator.netProfitLabel', {
              value: isExpired ? '—' : formatUsd(activeResult.netProfitUsd, true),
            })}
          </div>
          {isExpired ? (
            <>
              <p className="mt-1.5 text-xs text-[var(--accent-rose)]">{expiredWarningText}</p>
              <Link
                to="/"
                className="mt-2 inline-flex items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-[var(--accent-rose)] hover:bg-rose-500/20"
              >
                {t('detail.back')}
              </Link>
            </>
          ) : (
            isOffline && (
              <p className="mt-1.5 text-[11px] text-[var(--accent-amber)]">{offlineWarningText}</p>
            )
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
              {isExpired ? '—' : `${activeResult.buyQty.toFixed(6)} ${base}`}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.buyFee')}</span>
            <span className="font-mono tabular-nums text-[var(--accent-rose)]">
              {isExpired ? '—' : `-${formatUsd(activeResult.buyFeeUsd)}`}
            </span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.totalCost')}</span>
            <span className="font-mono tabular-nums">
              {isExpired ? '—' : formatUsd(activeResult.investmentUsd)}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="font-bold uppercase text-[11px] text-[var(--text-muted)]">
            {t('detail.calculator.sellSide')}
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellValue')}</span>
            <span className="font-mono font-semibold tabular-nums">
              {isExpired ? '—' : formatUsd(activeResult.sellTotalUsd)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">{t('detail.calculator.sellFee')}</span>
            <span className="font-mono tabular-nums text-[var(--accent-rose)]">
              {isExpired ? '—' : `-${formatUsd(activeResult.sellFeeUsd)}`}
            </span>
          </div>
          <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 font-semibold">
            <span>{t('detail.calculator.netSale')}</span>
            <span className="font-mono tabular-nums">
              {isExpired ? '—' : formatUsd(activeResult.sellTotalUsd - activeResult.sellFeeUsd)}
            </span>
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5 text-xs">
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.grossProfit')}</span>
          <span className="font-mono font-semibold tabular-nums">
            {isExpired ? '—' : formatUsd(activeResult.grossProfitUsd, true)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">{t('detail.calculator.tradeFees')}</span>
          <span className="font-mono tabular-nums text-[var(--accent-rose)]">
            {isExpired ? '—' : `-${formatUsd(activeResult.buyFeeUsd + activeResult.sellFeeUsd)}`}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[var(--text-secondary)]">
            {t('detail.calculator.onChainWithdraw', {
              network: detail.recommendedNetwork ?? '—',
            })}
          </span>
          <span className="font-mono tabular-nums text-[var(--accent-rose)]">
            {isExpired ? '—' : `-${formatUsd(activeResult.withdrawFeeUsd)}`}
          </span>
        </div>
        <div className="flex justify-between border-t border-[var(--border-subtle)] pt-2 text-sm font-bold">
          <span>{t('detail.calculator.finalNetProfit')}</span>
          <span className={`font-mono tabular-nums ${MODE_TEXT_CLASS[mode]}`}>
            {isExpired
              ? '—'
              : `${formatUsd(activeResult.netProfitUsd, true)} (${formatPct(activeResult.netProfitPct)})`}
          </span>
        </div>
      </div>
    </section>
  );
}
