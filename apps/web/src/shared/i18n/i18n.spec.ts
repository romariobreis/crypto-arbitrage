import { describe, expect, it } from 'vitest';
import i18n, { LOCALE_STORAGE_KEY, setAppLocale } from './index.js';
import en from './locales/en.json';
import ptBR from './locales/pt-BR.json';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('i18n configuration and locale parity', () => {
  it('has 100% matching translation keys between pt-BR and en', () => {
    const ptKeys = collectKeys(ptBR as Record<string, unknown>);
    const enKeys = collectKeys(en as Record<string, unknown>);
    expect(enKeys).toEqual(ptKeys);
  });

  it('switches language dynamically and persists to localStorage', () => {
    setAppLocale('en');
    expect(i18n.language).toBe('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(i18n.t('dashboard.live')).toBe('Live');

    setAppLocale('pt-BR');
    expect(i18n.language).toBe('pt-BR');
    expect(i18n.t('dashboard.live')).toBe('Ao vivo');
  });
});
