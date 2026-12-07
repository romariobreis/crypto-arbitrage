import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { apiClient, refreshAccessSession, setAccessToken } from '../../shared/api/client.js';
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

  const applyPreferences = useCallback(
    (prefs: UserPreferences) => {
      setPreferences(prefs);
      setTheme(prefs.theme);
      setAppLocale(prefs.locale);
    },
    [setTheme],
  );

  const loadPreferences = useCallback(async () => {
    try {
      const prefs = await apiClient.getPreferences();
      applyPreferences(prefs);
    } catch {
      // Keep local defaults if preferences fetch fails
    }
  }, [applyPreferences]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await refreshAccessSession();
        if (!active) return;
        if (session) {
          setUser(session.user);
          await loadPreferences();
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadPreferences]);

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
    await apiClient.logout();
    setAccessToken(null);
    setUser(null);
    setPreferences(DEFAULT_PREFERENCES);
  }, []);

  const completeOAuthCallback = useCallback(async () => {
    const session = await refreshAccessSession();
    if (!session) return false;
    setUser(session.user);
    await loadPreferences();
    return true;
  }, [loadPreferences]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>): Promise<UserPreferences | null> => {
      setPreferences((prev) => {
        const optimistic = { ...prev, ...patch };
        if (patch.theme) setTheme(patch.theme);
        if (patch.locale) setAppLocale(patch.locale);
        return optimistic;
      });
      if (!user) return null;
      try {
        const updated = await apiClient.patchPreferences(patch);
        setPreferences(updated);
        return updated;
      } catch {
        return null;
      }
    },
    [setTheme, user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        preferences,
        isLoading,
        login,
        register,
        logout,
        completeOAuthCallback,
        updatePreferences,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
