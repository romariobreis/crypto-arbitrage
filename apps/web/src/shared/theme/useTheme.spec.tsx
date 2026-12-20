import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY, applyThemeToDocument, useTheme } from './useTheme.js';

const THEME_INIT_SCRIPT = readFileSync(resolve(process.cwd(), 'public/theme-init.js'), 'utf-8');

function runThemeInitScript() {
  new Function(THEME_INIT_SCRIPT)();
}

describe('useTheme', () => {
  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.head.querySelector('meta[name="color-scheme"]')?.remove();
    document.head.querySelector('meta[name="theme-color"]')?.remove();
    applyThemeToDocument('dark');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toggles between dark and light themes, updates document meta tags, and persists to localStorage', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#090a0d',
    );

    act(() => {
      result.current.toggleTheme();
    });

    expect(result.current.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('only light');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'only light',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#f4f5f7',
    );
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    act(() => {
      result.current.setTheme('dark');
    });

    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#090a0d',
    );
  });

  it('keeps multiple simultaneous useTheme hook instances synchronized', () => {
    const first = renderHook(() => useTheme());
    const second = renderHook(() => useTheme());

    expect(first.result.current.theme).toBe('dark');
    expect(second.result.current.theme).toBe('dark');

    act(() => {
      first.result.current.setTheme('light');
    });

    expect(first.result.current.theme).toBe('light');
    expect(second.result.current.theme).toBe('light');

    act(() => {
      second.result.current.toggleTheme();
    });

    expect(first.result.current.theme).toBe('dark');
    expect(second.result.current.theme).toBe('dark');
  });

  it('syncs theme on valid StorageEvent and ignores invalid, unrelated, or other storageArea events', () => {
    const { result, unmount } = renderHook(() => useTheme());
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'light',
          storageArea: window.localStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('only light');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'sepia',
          storageArea: window.localStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('light');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'other:key',
          newValue: 'dark',
          storageArea: window.localStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('light');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'dark',
          storageArea: window.sessionStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('light');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'dark',
          storageArea: window.localStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    act(() => {
      result.current.setTheme('light');
    });
    expect(result.current.theme).toBe('light');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: null,
          newValue: null,
          storageArea: window.localStorage,
        }),
      );
    });
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    unmount();
    expect(removeListenerSpy).toHaveBeenCalledWith('storage', expect.any(Function));
  });

  it('does not crash when localStorage getItem or setItem throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    const { result } = renderHook(() => useTheme());
    expect(() => {
      act(() => {
        result.current.setTheme('light');
      });
    }).not.toThrow();
    expect(result.current.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('ignores StorageEvent when accessing window.localStorage throws', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');

    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const localStorageGetter = vi.fn(() => {
      throw new Error('storage denied');
    });
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: localStorageGetter,
    });
    const onError = vi.fn();
    window.addEventListener('error', onError);

    try {
      expect(() => {
        act(() => {
          window.dispatchEvent(
            new StorageEvent('storage', {
              key: THEME_STORAGE_KEY,
              newValue: 'light',
            }),
          );
        });
      }).not.toThrow();
      expect(localStorageGetter).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
      expect(result.current.theme).toBe('dark');
      expect(document.documentElement.dataset.theme).toBe('dark');
    } finally {
      window.removeEventListener('error', onError);
      if (originalDescriptor) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      } else {
        delete (window as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('falls back to dark theme on module load when localStorage.getItem throws', async () => {
    delete document.documentElement.dataset.theme;
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    vi.resetModules();
    const { useTheme: useFreshTheme } = await import('./useTheme.js');
    const { result } = renderHook(() => useFreshTheme());

    expect(getItemSpy).toHaveBeenCalledWith(THEME_STORAGE_KEY);
    expect(result.current.theme).toBe('dark');
  });

  it('applies theme correctly when executing public/theme-init.js', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    runThemeInitScript();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('only light');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'only light',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#f4f5f7',
    );

    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    runThemeInitScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#090a0d',
    );

    window.localStorage.setItem(THEME_STORAGE_KEY, 'invalid');
    runThemeInitScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#090a0d',
    );

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    document.documentElement.dataset.theme = 'light';
    runThemeInitScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      '#090a0d',
    );
  });
});
