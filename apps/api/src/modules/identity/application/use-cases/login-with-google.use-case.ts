import {
  InvalidCredentialsError,
  OAuthAccountConflictError,
} from '../../domain/errors/identity.errors.js';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';
import type { UserRepositoryPort } from '../../domain/ports/user-repository.port.js';
import { type AuthSessionResult, issueAuthSession } from './session-issuer.js';

export interface LoginWithGoogleInput {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl?: string | null;
}

export class LoginWithGoogleUseCase {
  constructor(
    private readonly userRepo: UserRepositoryPort,
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    private readonly tokenService: TokenServicePort,
  ) {}

  async execute(input: LoginWithGoogleInput): Promise<AuthSessionResult> {
    if (!input.emailVerified) {
      throw new InvalidCredentialsError();
    }

    const email = input.email.trim().toLowerCase();
    let user = await this.userRepo.findByGoogleId(input.googleId);

    if (!user) {
      const existingByEmail = await this.userRepo.findByEmail(email);
      if (existingByEmail) {
        if (existingByEmail.googleId && existingByEmail.googleId !== input.googleId) {
          throw new OAuthAccountConflictError();
        }
        if (existingByEmail.googleId === input.googleId) {
          user = existingByEmail;
        } else {
          // linkGoogleAccount atomically clears passwordHash and revokes pre-link refresh token families.
          user = await this.userRepo.linkGoogleAccount(
            existingByEmail.id,
            input.googleId,
            input.avatarUrl ?? null,
          );
        }
      } else {
        user = await this.userRepo.createWithDefaultPreferences({
          email,
          name: input.name.trim(),
          googleId: input.googleId,
          avatarUrl: input.avatarUrl ?? null,
        });
      }
    }

    return issueAuthSession(user, this.refreshTokenRepo, this.tokenService);
  }
}
