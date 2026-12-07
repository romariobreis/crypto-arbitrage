import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port.js';
import type { TokenServicePort } from '../../domain/ports/token-service.port.js';

export interface LogoutInput {
  refreshToken?: string;
}

export class LogoutUseCase {
  constructor(
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    private readonly tokenService: TokenServicePort,
  ) {}

  async execute(input: LogoutInput): Promise<void> {
    if (!input.refreshToken) {
      return;
    }

    const tokenHash = this.tokenService.hashOpaqueToken(input.refreshToken);
    const existing = await this.refreshTokenRepo.findByTokenHash(tokenHash);
    if (existing && existing.revokedAt === null) {
      await this.refreshTokenRepo.revokeById(existing.id, new Date());
    }
  }
}
