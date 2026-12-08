import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext.js';

export function AuthCallbackPage() {
  const { t } = useTranslation();
  const { completeOAuthCallback } = useAuth();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const ok = await completeOAuthCallback();
      if (!active) return;
      if (ok) {
        navigate('/', { replace: true });
      } else {
        setFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [completeOAuthCallback, navigate]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] px-4">
      <div
        role="status"
        aria-live="polite"
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-5 text-sm"
      >
        {failed ? t('auth.callbackError') : t('auth.callbackLoading')}
      </div>
    </main>
  );
}
