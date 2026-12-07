import { randomUUID } from 'node:crypto';
import {
  toPublicUser,
  type PublicUser,
  type UserEntity,
} from '../../domain/entities/user.entity.js';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';

export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthSessionResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

export async function issueAuthSession(
  user: UserEntity,
  refreshTokenRepo: RefreshTokenRepositoryPort,
  tokenService: TokenServicePort,
): Promise<AuthSessionResult> {
  const familyId = randomUUID();
  const rawRefreshToken = tokenService.generateOpaqueToken();
  const tokenHash = tokenService.hashOpaqueToken(rawRefreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await refreshTokenRepo.create({
    userId: user.id,
    tokenHash,
    familyId,
    expiresAt,
  });

  const accessToken = await tokenService.signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
  });

  return {
    user: toPublicUser(user),
    accessToken,
    refreshToken: rawRefreshToken,
  };
}
