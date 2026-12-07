import { toPublicUser } from '../../domain/entities/user.entity.js';
import {
  InvalidRefreshTokenError,
  RefreshTokenReuseDetectedError,
} from '../../domain/errors/identity.errors.js';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';
import type { UserRepositoryPort } from '../../domain/ports/user-repository.port.js';
import { type AuthSessionResult, REFRESH_TOKEN_TTL_MS } from './session-issuer.js';

export interface RefreshSessionInput {
  refreshToken: string;
}

export class RefreshSessionUseCase {
  constructor(
    private readonly userRepo: UserRepositoryPort,
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    private readonly tokenService: TokenServicePort,
  ) {}

  async execute(input: RefreshSessionInput): Promise<AuthSessionResult> {
    if (!input.refreshToken) {
      throw new InvalidRefreshTokenError();
    }

    const tokenHash = this.tokenService.hashOpaqueToken(input.refreshToken);
    const existing = await this.refreshTokenRepo.findByTokenHash(tokenHash);
    if (!existing) {
      throw new InvalidRefreshTokenError();
    }

    const now = new Date();
    if (existing.revokedAt !== null) {
      // Reuse of a rotated/revoked token compromises the whole family.
      await this.refreshTokenRepo.revokeFamily(existing.familyId, now);
      throw new RefreshTokenReuseDetectedError();
    }

    if (existing.expiresAt.getTime() <= now.getTime()) {
      throw new InvalidRefreshTokenError('Refresh token expired');
    }

    const user = await this.userRepo.findById(existing.userId);
    if (!user) {
      throw new InvalidRefreshTokenError();
    }

    const rawRefreshToken = this.tokenService.generateOpaqueToken();
    const newTokenHash = this.tokenService.hashOpaqueToken(rawRefreshToken);
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    const rotated = await this.refreshTokenRepo.rotate(
      existing.id,
      {
        userId: user.id,
        tokenHash: newTokenHash,
        familyId: existing.familyId,
        expiresAt,
      },
      now,
    );
    if (!rotated) {
      throw new RefreshTokenReuseDetectedError();
    }

    const accessToken = await this.tokenService.signAccessToken({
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
}
