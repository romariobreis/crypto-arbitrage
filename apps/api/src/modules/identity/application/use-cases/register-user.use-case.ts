import { EmailAlreadyExistsError } from '../../domain/errors/identity.errors.js';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port.js';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';
import type { UserRepositoryPort } from '../../domain/ports/user-repository.port.js';
import { type AuthSessionResult, issueAuthSession } from './session-issuer.js';

export interface RegisterUserInput {
  email: string;
  name: string;
  password: string;
}

export class RegisterUserUseCase {
  constructor(
    private readonly userRepo: UserRepositoryPort,
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    private readonly passwordHasher: PasswordHasherPort,
    private readonly tokenService: TokenServicePort,
  ) {}

  async execute(input: RegisterUserInput): Promise<AuthSessionResult> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.userRepo.findByEmail(email);
    if (existing) {
      throw new EmailAlreadyExistsError(email);
    }

    const passwordHash = await this.passwordHasher.hash(input.password);
    const user = await this.userRepo.createWithDefaultPreferences({
      email,
      name: input.name.trim(),
      passwordHash,
    });

    return issueAuthSession(user, this.refreshTokenRepo, this.tokenService);
  }
}
