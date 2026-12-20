import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY, applyThemeToDocument, useTheme } from './useTheme.js';

describe('useTheme', () => {
  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.head.querySelector('meta[name="color-scheme"]')?.remove();
    document.head.querySelector('meta[name="theme-color"]')?.remove();
    applyThemeToDocument('dark');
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
    expect(document.documentElement.style.colorScheme).toBe('light only');
    expect(document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'light only',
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
});
