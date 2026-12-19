import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import { ApiError, apiClient } from '../../shared/api/client.js';
import { setAppLocale, type SupportedLocale } from '../../shared/i18n/index.js';
import { useTheme } from '../../shared/theme/useTheme.js';
import { useAuth } from './AuthContext.js';

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({ name, email, password });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('auth.genericError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-10 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAppLocale((i18n.language === 'en' ? 'pt-BR' : 'en') as SupportedLocale)}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--control-border)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {i18n.language === 'en' ? t('nav.languageEn') : t('nav.languagePtBr')}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? t('nav.themeLight') : t('nav.themeDark')}
          className="p-2 rounded-lg border border-[var(--control-border)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8">
        <div className="mb-6">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] text-xs font-extrabold">
              SX
            </span>
            <h1 className="text-2xl font-bold tracking-tight">{t('auth.registerTitle')}</h1>
          </div>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            {t('auth.registerSubtitle')}
          </p>
        </div>

        <div
          id="auth-error"
          role="alert"
          aria-live="assertive"
          className={
            error
              ? 'mb-4 rounded-lg border border-[var(--accent-rose)]/40 bg-[var(--accent-rose)]/10 px-3 py-2 text-sm text-[var(--accent-rose)]'
              : 'sr-only'
          }
        >
          {error ?? ''}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="register-name"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              {t('auth.name')}
            </label>
            <input
              id="register-name"
              data-testid="register-name"
              type="text"
              required
              minLength={2}
              autoComplete="name"
              value={name}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'auth-error' : undefined}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
          </div>

          <div>
            <label
              htmlFor="register-email"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              {t('auth.email')}
            </label>
            <input
              id="register-email"
              data-testid="register-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'auth-error' : undefined}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
          </div>

          <div>
            <label
              htmlFor="register-password"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              {t('auth.password')}
            </label>
            <input
              id="register-password"
              data-testid="register-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'auth-error' : undefined}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-indigo)]"
            />
          </div>

          <button
            type="submit"
            data-testid="register-submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] hover:opacity-90 disabled:opacity-60 px-4 py-2.5 text-sm font-semibold transition cursor-pointer"
          >
            {submitting ? t('auth.creatingAccount') : t('auth.createAccount')}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
          <div className="flex-1 h-px bg-[var(--border-subtle)]" />
          <span>{t('auth.or')}</span>
          <div className="flex-1 h-px bg-[var(--border-subtle)]" />
        </div>

        <a
          href={apiClient.getGoogleAuthUrl()}
          data-testid="google-register-button"
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--control-border)] bg-[var(--bg-elevated)] hover:border-[var(--accent-indigo)] hover:bg-[var(--bg-card)] active:scale-[0.99] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {t('auth.continueWithGoogle')}
        </a>

        <p className="mt-6 text-center text-sm text-[var(--text-secondary)]">
          {t('auth.hasAccount')}{' '}
          <Link to="/login" className="font-semibold text-[var(--accent-indigo)] hover:underline">
            {t('auth.goToLogin')}
          </Link>
        </p>
      </div>
    </main>
  );
}
