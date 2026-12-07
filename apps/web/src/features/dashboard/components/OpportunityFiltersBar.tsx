import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { GitMerge, Search, Star } from 'lucide-react';
import { formatCompactUsd } from '../../../shared/utils/formatters.js';

interface OpportunityFiltersBarProps {
  search: string;
  onSearchChange: (val: string) => void;
  spreadMin: number;
  onSpreadMinChange: (val: number) => void;
  volumeMin: number;
  onVolumeMinChange: (val: number) => void;
  networkMatch: boolean;
  onNetworkMatchChange: (val: boolean) => void;
  onlyFavorites: boolean;
  onOnlyFavoritesChange: (val: boolean) => void;
}

export function OpportunityFiltersBar({
  search,
  onSearchChange,
  spreadMin,
  onSpreadMinChange,
  volumeMin,
  onVolumeMinChange,
  networkMatch,
  onNetworkMatchChange,
  onlyFavorites,
  onOnlyFavoritesChange,
}: OpportunityFiltersBarProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <section
      aria-label="Filters"
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 flex flex-wrap items-center gap-4"
    >
      <div className="relative flex-1 min-w-[220px]">
        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          data-testid="filter-search"
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('dashboard.filters.searchPlaceholder')}
          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-9 pr-8 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500"
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]">
          /
        </span>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <label
          htmlFor="spread-min-slider"
          className="text-[var(--text-secondary)] whitespace-nowrap"
        >
          {t('dashboard.filters.spreadMin')}
        </label>
        <input
          id="spread-min-slider"
          data-testid="filter-spread-min"
          type="range"
          min={0}
          max={10}
          step={0.1}
          value={spreadMin}
          onChange={(e) => onSpreadMinChange(Number(e.target.value))}
          className="w-24 accent-indigo-500 cursor-pointer"
        />
        <span className="font-mono font-semibold text-[var(--text-primary)] w-12 text-right">
          {spreadMin.toFixed(1)}%
        </span>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <label
          htmlFor="volume-min-slider"
          className="text-[var(--text-secondary)] whitespace-nowrap"
        >
          {t('dashboard.filters.volumeMin')}
        </label>
        <input
          id="volume-min-slider"
          data-testid="filter-volume-min"
          type="range"
          min={0}
          max={100_000}
          step={1_000}
          value={volumeMin}
          onChange={(e) => onVolumeMinChange(Number(e.target.value))}
          className="w-24 accent-indigo-500 cursor-pointer"
        />
        <span className="font-mono font-semibold text-[var(--text-primary)] w-14 text-right">
          {volumeMin === 0 ? '$0' : formatCompactUsd(volumeMin)}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="filter-network-match"
          aria-pressed={networkMatch}
          onClick={() => onNetworkMatchChange(!networkMatch)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
            networkMatch
              ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <GitMerge className="w-3.5 h-3.5" />
          {t('dashboard.filters.commonNetwork')}
        </button>

        <button
          type="button"
          data-testid="filter-only-favorites"
          aria-pressed={onlyFavorites}
          onClick={() => onOnlyFavoritesChange(!onlyFavorites)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
            onlyFavorites
              ? 'border-amber-500 bg-amber-500/20 text-amber-300'
              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Star className="w-3.5 h-3.5" />
          {t('dashboard.filters.favorites')}
        </button>
      </div>
    </section>
  );
}
