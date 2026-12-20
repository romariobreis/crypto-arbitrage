import { useCallback, useSyncExternalStore } from 'react';

export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'arb:theme';

const listeners = new Set<() => void>();

function readThemeFromEnvironment(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const attr = document.documentElement.dataset.theme;
    if (attr === 'light' || attr === 'dark') return attr;
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

let currentTheme: ThemeMode = readThemeFromEnvironment();

function setMetaContent(name: string, content: string): void {
  const head = document.head;
  if (!head) return;
  let meta = head.querySelector(`meta[name="${name}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', name);
    head.appendChild(meta);
  }
  meta.setAttribute('content', content);
}

function updateDocumentTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const colorScheme = theme === 'light' ? 'only light' : 'dark';
  const themeColor = theme === 'light' ? '#f4f5f7' : '#090a0d';

  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = colorScheme;
  setMetaContent('color-scheme', colorScheme);
  setMetaContent('theme-color', themeColor);
}

export function applyThemeToDocument(theme: ThemeMode): void {
  currentTheme = theme;
  updateDocumentTheme(theme);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  try {
    if (event.storageArea !== window.localStorage) return;
  } catch {
    return;
  }
  if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
  if (
    event.key === THEME_STORAGE_KEY &&
    event.newValue !== 'light' &&
    event.newValue !== 'dark' &&
    event.newValue !== null
  ) {
    return;
  }
  const next: ThemeMode = event.newValue === 'light' ? 'light' : 'dark';
  if (next === currentTheme) return;
  currentTheme = next;
  updateDocumentTheme(next);
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent);
    }
  };
}

function getSnapshot(): ThemeMode {
  return currentTheme;
}

function getServerSnapshot(): ThemeMode {
  return 'dark';
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setTheme = useCallback((next: ThemeMode) => {
    applyThemeToDocument(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = currentTheme === 'dark' ? 'light' : 'dark';
    applyThemeToDocument(next);
  }, []);

  return { theme, setTheme, toggleTheme };
}
