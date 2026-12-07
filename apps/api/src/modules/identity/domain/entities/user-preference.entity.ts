export type ThemePreference = 'dark' | 'light';
export type LocalePreference = 'pt-BR' | 'en';

export interface UserPreferenceEntity {
  id: string;
  userId: string;
  theme: ThemePreference;
  locale: LocalePreference;
  disabledRoutes: string[];
  favoritePairs: string[];
  updatedAt: Date;
}
