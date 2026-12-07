import { InvalidCredentialsError } from '../../domain/errors/identity.errors.js';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port.js';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';
import type { UserRepositoryPort } from '../../domain/ports/user-repository.port.js';
import { type AuthSessionResult, issueAuthSession } from './session-issuer.js';

export interface LoginWithPasswordInput {
  email: string;
  password: string;
}

export class LoginWithPasswordUseCase {
  constructor(
    private readonly userRepo: UserRepositoryPort,
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    private readonly passwordHasher: PasswordHasherPort,
    private readonly tokenService: TokenServicePort,
  ) {}

  async execute(input: LoginWithPasswordInput): Promise<AuthSessionResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.userRepo.findByEmail(email);
    if (!user || !user.passwordHash) {
      throw new InvalidCredentialsError();
    }

    const valid = await this.passwordHasher.verify(user.passwordHash, input.password);
    if (!valid) {
      throw new InvalidCredentialsError();
    }

    return issueAuthSession(user, this.refreshTokenRepo, this.tokenService);
  }
}
