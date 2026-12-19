import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import ptBR from './locales/pt-BR.json';

export type SupportedLocale = 'pt-BR' | 'en';

export const LOCALE_STORAGE_KEY = 'arb:locale';

function getInitialLocale(): SupportedLocale {
  if (typeof window === 'undefined') return 'pt-BR';
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'en' || saved === 'pt-BR') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'pt-BR';
}

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources: {
      'pt-BR': { translation: ptBR },
      en: { translation: en },
    },
    lng: getInitialLocale(),
    fallbackLng: 'pt-BR',
    interpolation: {
      escapeValue: false,
    },
  });
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = i18n.language;
}

export function setAppLocale(locale: SupportedLocale): void {
  void i18n.changeLanguage(locale);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignore storage access errors
    }
    document.documentElement.lang = locale;
  }
}

export default i18n;
