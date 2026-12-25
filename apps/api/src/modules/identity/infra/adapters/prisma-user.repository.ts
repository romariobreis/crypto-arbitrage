import type {
  LocalePreference as PrismaLocale,
  ThemePreference as PrismaTheme,
  User as PrismaUser,
  UserPreference as PrismaUserPreference,
} from '@arb/database';
import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/database/prisma.service.js';
import type { UserEntity } from '../../domain/entities/user.entity.js';
import {
  EmailAlreadyExistsError,
  OAuthAccountConflictError,
  UserNotFoundError,
} from '../../domain/errors/identity.errors.js';
import type {
  LocalePreference,
  ThemePreference,
  UserPreferenceEntity,
} from '../../domain/entities/user-preference.entity.js';
import type {
  CreateUserInput,
  UpdatePreferencesInput,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port.js';

function toDomainUser(row: PrismaUser): UserEntity {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    passwordHash: row.passwordHash,
    googleId: row.googleId,
    role: row.role,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDomainTheme(theme: PrismaTheme): ThemePreference {
  return theme === 'LIGHT' ? 'light' : 'dark';
}

function toPrismaTheme(theme: ThemePreference): PrismaTheme {
  return theme === 'light' ? 'LIGHT' : 'DARK';
}

function toDomainLocale(locale: PrismaLocale): LocalePreference {
  return locale === 'EN' ? 'en' : 'pt-BR';
}

function toPrismaLocale(locale: LocalePreference): PrismaLocale {
  return locale === 'en' ? 'EN' : 'PT_BR';
}

function toDomainPreference(row: PrismaUserPreference): UserPreferenceEntity {
  return {
    id: row.id,
    userId: row.userId,
    theme: toDomainTheme(row.theme),
    locale: toDomainLocale(row.locale),
    disabledRoutes: [...row.disabledRoutes],
    favoritePairs: [...row.favoritePairs],
    updatedAt: row.updatedAt,
  };
}

function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

@Injectable()
export class PrismaUserRepository implements UserRepositoryPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? toDomainUser(row) : null;
  }

  async findByEmail(email: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row ? toDomainUser(row) : null;
  }

  async findByGoogleId(googleId: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { googleId } });
    return row ? toDomainUser(row) : null;
  }

  async createWithDefaultPreferences(input: CreateUserInput): Promise<UserEntity> {
    try {
      const row = await this.prisma.user.create({
        data: {
          email: input.email,
          name: input.name,
          avatarUrl: input.avatarUrl ?? null,
          passwordHash: input.passwordHash ?? null,
          googleId: input.googleId ?? null,
          preference: {
            create: {},
          },
        },
      });
      return toDomainUser(row);
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new EmailAlreadyExistsError(input.email);
      }
      throw error;
    }
  }

  async linkGoogleAccount(
    userId: string,
    googleId: string,
    avatarUrl?: string | null,
  ): Promise<UserEntity> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the user row first so concurrent refresh rotations (FOR SHARE) cannot slip past revocation.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;

      let updated: { count: number };
      try {
        updated = await tx.user.updateMany({
          where: { id: userId, googleId: null },
          data: {
            googleId,
            // Clear any pre-registered password so an unverified account cannot be hijacked via password login.
            passwordHash: null,
            ...(avatarUrl ? { avatarUrl } : {}),
          },
        });
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new OAuthAccountConflictError();
        }
        throw error;
      }

      if (updated.count === 0) {
        const current = await tx.user.findUnique({ where: { id: userId } });
        if (!current) {
          throw new UserNotFoundError(userId);
        }
        if (current.googleId === googleId) {
          return toDomainUser(current);
        }
        throw new OAuthAccountConflictError();
      }

      // Atomically revoke all pre-link refresh token sessions so password-era sessions cannot persist after linking.
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const linked = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      return toDomainUser(linked);
    });
  }

  async findPreferencesByUserId(userId: string): Promise<UserPreferenceEntity | null> {
    const row = await this.prisma.userPreference.findUnique({
      where: { userId },
    });
    return row ? toDomainPreference(row) : null;
  }

  async upsertPreferences(
    userId: string,
    input: UpdatePreferencesInput,
  ): Promise<UserPreferenceEntity> {
    const updateData = {
      ...(input.theme !== undefined ? { theme: toPrismaTheme(input.theme) } : {}),
      ...(input.locale !== undefined ? { locale: toPrismaLocale(input.locale) } : {}),
      ...(input.disabledRoutes !== undefined ? { disabledRoutes: input.disabledRoutes } : {}),
      ...(input.favoritePairs !== undefined ? { favoritePairs: input.favoritePairs } : {}),
    };

    const row = await this.prisma.userPreference.upsert({
      where: { userId },
      update: updateData,
      create: {
        userId,
        ...updateData,
      },
    });
    return toDomainPreference(row);
  }
}
