import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { GitMerge, RotateCcw, Search, Star, X } from 'lucide-react';
import { formatCompactUsd } from '../../../shared/utils/formatters.js';

const SPREAD_PRESETS = [0, 0.5, 1, 2] as const;
const VOLUME_PRESETS = [0, 5000, 25000, 100000] as const;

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
  hasActiveFilters?: boolean;
  onResetAll?: () => void;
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
  hasActiveFilters,
  onResetAll,
}: OpportunityFiltersBarProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  const isAnyFilterActive =
    hasActiveFilters ??
    Boolean(search.trim() || spreadMin > 0 || volumeMin > 0 || networkMatch || onlyFavorites);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }

      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;

      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.matches('input, textarea, select, button, a, [contenteditable="true"]') ||
          active.isContentEditable)
      ) {
        return;
      }

      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const formattedVolumeMin = volumeMin === 0 ? '$0' : formatCompactUsd(volumeMin);

  return (
    <section
      aria-label={t('dashboard.filters.sectionLabel')}
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 flex flex-wrap items-center gap-3"
    >
      <div className="relative flex-1 min-w-[200px]">
        <label htmlFor="opportunity-search" className="sr-only">
          {t('dashboard.filters.searchLabel')}
        </label>
        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id="opportunity-search"
          ref={inputRef}
          data-testid="filter-search"
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('dashboard.filters.searchPlaceholder')}
          className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--bg-input)] pl-9 pr-8 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-indigo)] transition"
        />
        {search ? (
          <button
            type="button"
            data-testid="filter-search-clear"
            aria-label={t('dashboard.filters.clearSearch')}
            onClick={() => onSearchChange('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]">
            /
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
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
          max={5}
          step={0.1}
          value={Math.min(5, spreadMin)}
          aria-valuetext={`${spreadMin.toFixed(1)}%`}
          onChange={(e) => onSpreadMinChange(Number(e.target.value))}
          className="w-28 sm:w-32 accent-[var(--accent-indigo)] cursor-pointer"
        />
        <output
          htmlFor="spread-min-slider"
          className="font-mono font-semibold tabular-nums text-[var(--text-primary)] w-11 text-right"
        >
          {spreadMin.toFixed(1)}%
        </output>
        <div className="flex items-center gap-1">
          {SPREAD_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              data-testid={`filter-spread-preset-${preset}`}
              aria-pressed={spreadMin === preset}
              onClick={() => onSpreadMinChange(preset)}
              className={`px-1.5 py-1 rounded text-[10px] font-mono tabular-nums border transition cursor-pointer ${
                spreadMin === preset
                  ? 'border-[var(--accent-indigo)] bg-[var(--accent-indigo)]/15 text-[var(--accent-indigo)] font-semibold'
                  : 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              {preset}%
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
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
          max={1_000_000}
          step={10_000}
          value={Math.min(1_000_000, volumeMin)}
          aria-valuetext={formattedVolumeMin}
          onChange={(e) => onVolumeMinChange(Number(e.target.value))}
          className="w-28 sm:w-32 accent-[var(--accent-indigo)] cursor-pointer"
        />
        <output
          htmlFor="volume-min-slider"
          className="font-mono font-semibold tabular-nums text-[var(--text-primary)] w-16 text-right"
        >
          {formattedVolumeMin}
        </output>
        <div className="flex items-center gap-1">
          {VOLUME_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              data-testid={`filter-volume-preset-${preset}`}
              aria-pressed={volumeMin === preset}
              onClick={() => onVolumeMinChange(preset)}
              className={`px-1.5 py-1 rounded text-[10px] font-mono tabular-nums border transition cursor-pointer ${
                volumeMin === preset
                  ? 'border-[var(--accent-indigo)] bg-[var(--accent-indigo)]/15 text-[var(--accent-indigo)] font-semibold'
                  : 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              {preset === 0 ? '$0' : formatCompactUsd(preset)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="filter-network-match"
          aria-pressed={networkMatch}
          onClick={() => onNetworkMatchChange(!networkMatch)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
            networkMatch
              ? 'border-[var(--accent-indigo)] bg-[var(--accent-indigo)]/15 text-[var(--accent-indigo)]'
              : 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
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
              ? 'border-[var(--accent-amber)] bg-[var(--accent-amber)]/15 text-[var(--accent-amber)]'
              : 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Star className="w-3.5 h-3.5" />
          {t('dashboard.filters.favorites')}
        </button>

        {onResetAll && (
          <button
            type="button"
            data-testid="filter-reset-all"
            disabled={!isAnyFilterActive}
            onClick={onResetAll}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              isAnyFilterActive
                ? 'border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer'
                : 'border-[var(--border-subtle)]/50 bg-[var(--bg-elevated)]/40 text-[var(--text-muted)] opacity-50 cursor-not-allowed'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('dashboard.filters.resetAll')}
          </button>
        )}
      </div>
    </section>
  );
}
