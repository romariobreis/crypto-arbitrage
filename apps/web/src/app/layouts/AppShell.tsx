import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, LogOut, Moon, Sun, X, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext.js';
import { apiClient } from '../../shared/api/client.js';
import { setAppLocale, type SupportedLocale } from '../../shared/i18n/index.js';
import { useTheme } from '../../shared/theme/useTheme.js';
import { EXCHANGE_LABELS } from '../../shared/utils/formatters.js';

interface AppShellProps {
  children: ReactNode;
  breadcrumbTail?: string;
}

export function AppShell({ children }: AppShellProps) {
  const { t, i18n } = useTranslation();
  const { user, logout, updatePreferences } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [healthOpen, setHealthOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const dialogHeadingRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!healthOpen) return;
    dialogHeadingRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHealthOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        dialogRef.current &&
        !dialogRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setHealthOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [healthOpen]);

  const {
    data: healthData,
    isLoading: healthLoading,
    isError: healthError,
  } = useQuery({
    queryKey: ['exchange-health'],
    queryFn: () => apiClient.getExchangesHealth(),
    refetchInterval: 15_000,
    enabled: Boolean(user),
  });

  const exchanges = healthData?.exchanges ?? [];
  const degradedCount = exchanges.filter((e) => e.status !== 'healthy').length;

  const healthIconColor = healthError
    ? 'text-[var(--accent-rose)]'
    : healthLoading || exchanges.length === 0
      ? 'text-[var(--text-muted)]'
      : degradedCount > 0
        ? 'text-[var(--accent-amber)]'
        : 'text-[var(--accent-emerald)]';

  const healthSummary = healthError
    ? '!/10'
    : healthLoading || exchanges.length === 0
      ? '—/10'
      : `${exchanges.length - degradedCount}/${exchanges.length}`;

  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    toggleTheme();
    void updatePreferences({ theme: next });
  };

  const handleLocaleChange = (nextLocale: SupportedLocale) => {
    setAppLocale(nextLocale);
    void updatePreferences({ locale: nextLocale });
  };

  const currentLocale = (i18n.language === 'en' ? 'en' : 'pt-BR') as SupportedLocale;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-[var(--bg-card)] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[var(--text-primary)] focus:border focus:border-[var(--accent-indigo)]"
      >
        {t('nav.skipToContent')}
      </a>
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-card)]/95 backdrop-blur">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 font-bold text-sm tracking-tight text-[var(--text-primary)] shrink-0"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] text-xs font-extrabold">
                SX
              </span>
              <span className="hidden sm:inline">{t('brand.name')}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="locale-toggle"
              aria-label={`${currentLocale === 'en' ? t('nav.languageEn') : t('nav.languagePtBr')} — ${t('common.language')}`}
              onClick={() => handleLocaleChange(currentLocale === 'en' ? 'pt-BR' : 'en')}
              className="h-8 px-2.5 inline-flex items-center justify-center rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-indigo)] cursor-pointer transition-colors"
            >
              <span lang={currentLocale === 'en' ? 'en' : 'pt-BR'}>
                {currentLocale === 'en' ? t('nav.languageEn') : t('nav.languagePtBr')}
              </span>
            </button>

            <button
              type="button"
              data-testid="theme-toggle"
              onClick={handleToggleTheme}
              aria-label={theme === 'dark' ? t('nav.themeLight') : t('nav.themeDark')}
              title={theme === 'dark' ? t('nav.themeLight') : t('nav.themeDark')}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                ref={triggerRef}
                type="button"
                data-testid="exchange-health-trigger"
                onClick={() => setHealthOpen((prev) => !prev)}
                aria-expanded={healthOpen}
                aria-label={`${healthSummary} ${t('nav.exchangesHealth')}`}
                className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Activity className={`w-3.5 h-3.5 ${healthIconColor}`} />
                <span>{healthSummary}</span>
              </button>

              {healthOpen && (
                <div
                  ref={dialogRef}
                  role="dialog"
                  aria-label={t('health.title')}
                  className="absolute right-0 mt-2 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 shadow-2xl z-40"
                >
                  <div className="flex items-center justify-between mb-2">
                    <div
                      ref={dialogHeadingRef}
                      tabIndex={-1}
                      className="text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
                    >
                      {t('health.title')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setHealthOpen(false);
                        triggerRef.current?.focus();
                      }}
                      aria-label={t('health.close')}
                      className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {healthError ? (
                    <p className="text-xs text-[var(--accent-rose)] py-2">{t('health.error')}</p>
                  ) : healthLoading || exchanges.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-2">
                      {healthLoading ? t('health.loading') : t('health.noData')}
                    </p>
                  ) : (
                    <ul className="space-y-1.5 max-h-72 overflow-y-auto">
                      {exchanges.map((ex) => {
                        const StatusIcon =
                          ex.status === 'healthy'
                            ? CheckCircle2
                            : ex.status === 'degraded'
                              ? AlertTriangle
                              : XCircle;
                        const statusTextColor =
                          ex.status === 'healthy'
                            ? 'text-[var(--accent-emerald)]'
                            : ex.status === 'degraded'
                              ? 'text-[var(--accent-amber)]'
                              : 'text-[var(--accent-rose)]';
                        const statusLabel =
                          ex.status === 'healthy'
                            ? t('health.healthy')
                            : ex.status === 'degraded'
                              ? t('health.degraded')
                              : t('health.down');
                        const sourceLabel =
                          ex.activeSource === 'ws_direct'
                            ? t('health.wsDirect')
                            : ex.activeSource === 'ccxt_rest_fallback'
                              ? t('health.ccxtFallback')
                              : ex.activeSource === 'direct_rest_fallback'
                                ? t('health.directRest')
                                : t('health.mock');

                        return (
                          <li
                            key={ex.exchange}
                            className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-md bg-[var(--bg-elevated)]"
                          >
                            <span className="flex items-center gap-1.5 font-medium min-w-0">
                              <StatusIcon
                                className={`w-3.5 h-3.5 shrink-0 ${statusTextColor}`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{EXCHANGE_LABELS[ex.exchange]}</span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0 text-[11px]">
                              <span className={`font-medium ${statusTextColor}`}>
                                {statusLabel}
                              </span>
                              <span className="text-[var(--text-muted)]">· {sourceLabel}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {user && (
              <div className="flex items-center gap-2 pl-2 border-l border-[var(--border-subtle)]">
                <span className="hidden lg:inline text-xs font-medium text-[var(--text-secondary)] max-w-[140px] truncate">
                  {user.name}
                </span>
                <button
                  type="button"
                  data-testid="logout-button"
                  onClick={() => void logout()}
                  aria-label={t('nav.logout')}
                  title={t('nav.logout')}
                  className="h-8 inline-flex items-center gap-1 rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent-rose)] cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('nav.logout')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 focus:outline-none"
      >
        {children}
      </main>
    </div>
  );
}
