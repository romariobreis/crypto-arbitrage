import type { RefreshToken as PrismaRefreshToken } from '@arb/database';
import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/database/prisma.service.js';
import type { RefreshTokenEntity } from '../../domain/entities/refresh-token.entity.js';
import type {
  CreateRefreshTokenInput,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port.js';

function toDomainRefreshToken(row: PrismaRefreshToken): RefreshTokenEntity {
  return {
    id: row.id,
    userId: row.userId,
    tokenHash: row.tokenHash,
    familyId: row.familyId,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class PrismaRefreshTokenRepository implements RefreshTokenRepositoryPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity> {
    const row = await this.prisma.refreshToken.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        familyId: input.familyId,
        expiresAt: input.expiresAt,
      },
    });
    return toDomainRefreshToken(row);
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
    return row ? toDomainRefreshToken(row) : null;
  }

  async revokeById(id: string, revokedAt: Date): Promise<void> {
    await this.prisma.refreshToken.update({
      where: { id },
      data: { revokedAt },
    });
  }

  async revokeFamily(familyId: string, revokedAt: Date): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt },
    });
  }

  async rotate(
    oldTokenId: string,
    newToken: CreateRefreshTokenInput,
    revokedAt: Date,
  ): Promise<RefreshTokenEntity> {
    const [, created] = await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: oldTokenId },
        data: { revokedAt },
      }),
      this.prisma.refreshToken.create({
        data: {
          userId: newToken.userId,
          tokenHash: newToken.tokenHash,
          familyId: newToken.familyId,
          expiresAt: newToken.expiresAt,
        },
      }),
    ]);

    return toDomainRefreshToken(created);
  }
}
