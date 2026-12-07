import type { UserEntity } from '../entities/user.entity.js';
import type {
  LocalePreference,
  ThemePreference,
  UserPreferenceEntity,
} from '../entities/user-preference.entity.js';

export interface CreateUserInput {
  email: string;
  name: string;
  avatarUrl?: string | null;
  passwordHash?: string | null;
  googleId?: string | null;
}

export interface UpdatePreferencesInput {
  theme?: ThemePreference;
  locale?: LocalePreference;
  disabledRoutes?: string[];
  favoritePairs?: string[];
}

export const USER_REPOSITORY_PORT = Symbol('USER_REPOSITORY_PORT');

export interface UserRepositoryPort {
  findById(id: string): Promise<UserEntity | null>;
  findByEmail(email: string): Promise<UserEntity | null>;
  findByGoogleId(googleId: string): Promise<UserEntity | null>;
  createWithDefaultPreferences(input: CreateUserInput): Promise<UserEntity>;
  linkGoogleAccount(
    userId: string,
    googleId: string,
    avatarUrl?: string | null,
  ): Promise<UserEntity>;
  findPreferencesByUserId(userId: string): Promise<UserPreferenceEntity | null>;
  upsertPreferences(userId: string, input: UpdatePreferencesInput): Promise<UserPreferenceEntity>;
}
