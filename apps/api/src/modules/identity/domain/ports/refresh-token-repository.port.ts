import type { RefreshTokenEntity } from '../entities/refresh-token.entity.js';

export interface CreateRefreshTokenInput {
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
}

export const REFRESH_TOKEN_REPOSITORY_PORT = Symbol('REFRESH_TOKEN_REPOSITORY_PORT');

export interface RefreshTokenRepositoryPort {
  create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity>;
  findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null>;
  revokeById(id: string, revokedAt: Date): Promise<void>;
  revokeFamily(familyId: string, revokedAt: Date): Promise<void>;
  rotate(
    oldTokenId: string,
    newToken: CreateRefreshTokenInput,
    revokedAt: Date,
  ): Promise<RefreshTokenEntity | null>;
}
