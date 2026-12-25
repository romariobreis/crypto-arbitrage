import { createHash, randomUUID } from 'node:crypto';
import type { RefreshTokenEntity } from '../domain/entities/refresh-token.entity.js';
import type { UserEntity } from '../domain/entities/user.entity.js';
import type { UserPreferenceEntity } from '../domain/entities/user-preference.entity.js';
import type { PasswordHasherPort } from '../domain/ports/password-hasher.port.js';
import type {
  CreateRefreshTokenInput,
  RefreshTokenRepositoryPort,
} from '../domain/ports/refresh-token-repository.port.js';
import type {
  AccessTokenPayload,
  TokenServicePort,
  VerifiedAccessToken,
} from '../domain/ports/token-service.port.js';
import type {
  CreateUserInput,
  UpdatePreferencesInput,
  UserRepositoryPort,
} from '../domain/ports/user-repository.port.js';

export class InMemoryUserRepository implements UserRepositoryPort {
  readonly users = new Map<string, UserEntity>();
  readonly preferences = new Map<string, UserPreferenceEntity>();

  constructor(private readonly refreshTokenRepo?: InMemoryRefreshTokenRepository) {}

  async findById(id: string): Promise<UserEntity | null> {
    return this.users.get(id) ?? null;
  }

  async findByEmail(email: string): Promise<UserEntity | null> {
    for (const user of this.users.values()) {
      if (user.email === email) {
        return user;
      }
    }
    return null;
  }

  async findByGoogleId(googleId: string): Promise<UserEntity | null> {
    for (const user of this.users.values()) {
      if (user.googleId === googleId) {
        return user;
      }
    }
    return null;
  }

  async createWithDefaultPreferences(input: CreateUserInput): Promise<UserEntity> {
    const now = new Date();
    const user: UserEntity = {
      id: randomUUID(),
      email: input.email,
      name: input.name,
      avatarUrl: input.avatarUrl ?? null,
      passwordHash: input.passwordHash ?? null,
      googleId: input.googleId ?? null,
      role: 'USER',
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.preferences.set(user.id, {
      id: randomUUID(),
      userId: user.id,
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [],
      favoritePairs: [],
      updatedAt: now,
    });
    return user;
  }

  async linkGoogleAccount(
    userId: string,
    googleId: string,
    avatarUrl?: string | null,
  ): Promise<UserEntity> {
    const user = this.users.get(userId);
    if (!user) {
      throw new Error(`User not found: ${userId}`);
    }
    const now = new Date();
    const updated: UserEntity = {
      ...user,
      googleId,
      passwordHash: null,
      avatarUrl: avatarUrl ?? user.avatarUrl,
      updatedAt: now,
    };
    this.users.set(userId, updated);
    this.refreshTokenRepo?.revokeAllForUser(userId, now);
    return updated;
  }

  async findPreferencesByUserId(userId: string): Promise<UserPreferenceEntity | null> {
    return this.preferences.get(userId) ?? null;
  }

  async upsertPreferences(
    userId: string,
    input: UpdatePreferencesInput,
  ): Promise<UserPreferenceEntity> {
    const existing = this.preferences.get(userId);
    const updated: UserPreferenceEntity = {
      id: existing?.id ?? randomUUID(),
      userId,
      theme: input.theme ?? existing?.theme ?? 'dark',
      locale: input.locale ?? existing?.locale ?? 'pt-BR',
      disabledRoutes: input.disabledRoutes ?? existing?.disabledRoutes ?? [],
      favoritePairs: input.favoritePairs ?? existing?.favoritePairs ?? [],
      updatedAt: new Date(),
    };
    this.preferences.set(userId, updated);
    return updated;
  }
}

export class InMemoryRefreshTokenRepository implements RefreshTokenRepositoryPort {
  readonly tokens = new Map<string, RefreshTokenEntity>();

  async create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity> {
    const entity: RefreshTokenEntity = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      familyId: input.familyId,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.tokens.set(entity.id, entity);
    return entity;
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null> {
    for (const token of this.tokens.values()) {
      if (token.tokenHash === tokenHash) {
        return token;
      }
    }
    return null;
  }

  async revokeById(id: string, revokedAt: Date): Promise<void> {
    const existing = this.tokens.get(id);
    if (existing) {
      this.tokens.set(id, { ...existing, revokedAt });
    }
  }

  async revokeFamily(familyId: string, revokedAt: Date): Promise<void> {
    for (const [id, token] of this.tokens.entries()) {
      if (token.familyId === familyId && token.revokedAt === null) {
        this.tokens.set(id, { ...token, revokedAt });
      }
    }
  }

  revokeAllForUser(userId: string, revokedAt: Date): void {
    for (const [id, token] of this.tokens.entries()) {
      if (token.userId === userId && token.revokedAt === null) {
        this.tokens.set(id, { ...token, revokedAt });
      }
    }
  }

  async rotate(
    oldTokenId: string,
    newToken: CreateRefreshTokenInput,
    revokedAt: Date,
  ): Promise<RefreshTokenEntity | null> {
    const existing = this.tokens.get(oldTokenId);
    if (!existing || existing.revokedAt !== null) {
      await this.revokeFamily(newToken.familyId, revokedAt);
      return null;
    }
    this.tokens.set(oldTokenId, { ...existing, revokedAt });
    return this.create(newToken);
  }
}

export class FakePasswordHasher implements PasswordHasherPort {
  async hash(plainPassword: string): Promise<string> {
    return `hashed:${plainPassword}`;
  }

  async verify(hash: string, plainPassword: string): Promise<boolean> {
    return hash === `hashed:${plainPassword}`;
  }
}

export class FakeTokenService implements TokenServicePort {
  private counter = 0;

  async signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return Buffer.from(JSON.stringify(payload)).toString('base64url');
  }

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    const decoded = JSON.parse(
      Buffer.from(token, 'base64url').toString('utf8'),
    ) as VerifiedAccessToken;
    return decoded;
  }

  generateOpaqueToken(): string {
    this.counter += 1;
    return `opaque-token-${this.counter}`;
  }

  hashOpaqueToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
