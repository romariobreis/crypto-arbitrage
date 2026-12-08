import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  apiClient,
  onSessionExpired,
  refreshAccessSession,
  setAccessToken,
} from '../../shared/api/client.js';
import type { PublicUser, UserPreferences } from '../../shared/api/types.js';
import { setAppLocale } from '../../shared/i18n/index.js';
import { useTheme } from '../../shared/theme/useTheme.js';

interface AuthContextValue {
  user: PublicUser | null;
  preferences: UserPreferences;
  isLoading: boolean;
  login: (input: { email: string; password: string }) => Promise<void>;
  register: (input: { name: string; email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  completeOAuthCallback: () => Promise<boolean>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<UserPreferences | null>;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'dark',
  locale: 'pt-BR',
  disabledRoutes: [],
  favoritePairs: [],
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [isLoading, setIsLoading] = useState(true);
  const { setTheme } = useTheme();
  const queryClient = useQueryClient();
  const patchSeqRef = useRef(0);
  const preferencesRef = useRef<UserPreferences>(DEFAULT_PREFERENCES);
  preferencesRef.current = preferences;

  const applyPreferences = useCallback(
    (prefs: UserPreferences) => {
      setPreferences(prefs);
      setTheme(prefs.theme);
      setAppLocale(prefs.locale);
    },
    [setTheme],
  );

  const clearLocalSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setPreferences(DEFAULT_PREFERENCES);
    try {
      sessionStorage.removeItem('arb:dashboard:filters');
    } catch {
      // Ignore storage access errors
    }
    queryClient.clear();
  }, [queryClient]);

  const loadPreferences = useCallback(async () => {
    try {
      const prefs = await apiClient.getPreferences();
      applyPreferences(prefs);
    } catch {
      // Keep local defaults if preferences fetch fails
    }
  }, [applyPreferences]);

  useEffect(() => {
    return onSessionExpired(clearLocalSession);
  }, [clearLocalSession]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await refreshAccessSession();
        if (!active) return;
        if (session) {
          let prefs: UserPreferences | null = null;
          try {
            prefs = await apiClient.getPreferences();
          } catch {
            // Keep local defaults if preferences fetch fails
          }
          if (!active) return;
          setUser(session.user);
          if (prefs) {
            applyPreferences(prefs);
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyPreferences]);

  const login = useCallback(
    async (input: { email: string; password: string }) => {
      const session = await apiClient.login(input);
      setUser(session.user);
      await loadPreferences();
    },
    [loadPreferences],
  );

  const register = useCallback(
    async (input: { name: string; email: string; password: string }) => {
      const session = await apiClient.register(input);
      setUser(session.user);
      await loadPreferences();
    },
    [loadPreferences],
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.logout();
    } finally {
      clearLocalSession();
    }
  }, [clearLocalSession]);

  const completeOAuthCallback = useCallback(async () => {
    const session = await refreshAccessSession();
    if (!session) return false;
    setUser(session.user);
    await loadPreferences();
    return true;
  }, [loadPreferences]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>): Promise<UserPreferences | null> => {
      const prevPrefs = preferencesRef.current;
      setPreferences((prev) => ({ ...prev, ...patch }));
      if (patch.theme) setTheme(patch.theme);
      if (patch.locale) setAppLocale(patch.locale);

      if (!user) return null;

      const seq = ++patchSeqRef.current;
      try {
        const updated = await apiClient.patchPreferences(patch);
        if (seq === patchSeqRef.current) {
          applyPreferences(updated);
        }
        return updated;
      } catch {
        if (seq === patchSeqRef.current) {
          applyPreferences(prevPrefs);
        }
        return null;
      }
    },
    [applyPreferences, setTheme, user],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      preferences,
      isLoading,
      login,
      register,
      logout,
      completeOAuthCallback,
      updatePreferences,
    }),
    [
      user,
      preferences,
      isLoading,
      login,
      register,
      logout,
      completeOAuthCallback,
      updatePreferences,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
