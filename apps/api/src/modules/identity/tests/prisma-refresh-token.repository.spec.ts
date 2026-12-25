import type { RefreshToken as PrismaRefreshToken } from '@arb/database';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../common/database/prisma.service.js';
import type { CreateRefreshTokenInput } from '../domain/ports/refresh-token-repository.port.js';
import { PrismaRefreshTokenRepository } from '../infra/adapters/prisma-refresh-token.repository.js';

function createPrismaRefreshTokenRow(
  overrides: Partial<PrismaRefreshToken> = {},
): PrismaRefreshToken {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'token-new',
    userId: 'user-1',
    tokenHash: 'new-token-hash',
    familyId: 'family-1',
    expiresAt: new Date('2026-01-08T00:00:00.000Z'),
    revokedAt: null,
    createdAt: now,
    ...overrides,
  };
}

function createFakePrisma(options?: {
  txQueryRaw?: ReturnType<typeof vi.fn>;
  txRefreshTokenUpdateMany?: ReturnType<typeof vi.fn>;
  txRefreshTokenCreate?: ReturnType<typeof vi.fn>;
}) {
  const tx = {
    $queryRaw: options?.txQueryRaw ?? vi.fn().mockResolvedValue([{ id: 'user-1' }]),
    refreshToken: {
      updateMany: options?.txRefreshTokenUpdateMany ?? vi.fn().mockResolvedValue({ count: 1 }),
      create:
        options?.txRefreshTokenCreate ?? vi.fn().mockResolvedValue(createPrismaRefreshTokenRow()),
    },
  };

  const topLevelQueryRaw = vi.fn();
  const topLevelRefreshTokenCreate = vi.fn();
  const topLevelRefreshTokenFindUnique = vi.fn();
  const topLevelRefreshTokenUpdate = vi.fn();
  const topLevelRefreshTokenUpdateMany = vi.fn();
  const transaction = vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx));

  const prisma = {
    $transaction: transaction,
    $queryRaw: topLevelQueryRaw,
    refreshToken: {
      create: topLevelRefreshTokenCreate,
      findUnique: topLevelRefreshTokenFindUnique,
      update: topLevelRefreshTokenUpdate,
      updateMany: topLevelRefreshTokenUpdateMany,
    },
  } as unknown as PrismaService;

  return {
    prisma,
    tx,
    transaction,
    topLevelQueryRaw,
    topLevelRefreshTokenCreate,
    topLevelRefreshTokenFindUnique,
    topLevelRefreshTokenUpdate,
    topLevelRefreshTokenUpdateMany,
  };
}

describe('PrismaRefreshTokenRepository.rotate', () => {
  const newToken: CreateRefreshTokenInput = {
    userId: 'user-1',
    tokenHash: 'new-token-hash',
    familyId: 'family-1',
    expiresAt: new Date('2026-01-08T00:00:00.000Z'),
  };
  const revokedAt = new Date('2026-01-02T00:00:00.000Z');

  it('locks user row FOR SHARE, rotates old token, creates new token, and returns mapped entity inside a single transaction', async () => {
    const createdRow = createPrismaRefreshTokenRow();
    const txQueryRaw = vi.fn().mockResolvedValue([{ id: newToken.userId }]);
    const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txRefreshTokenCreate = vi.fn().mockResolvedValue(createdRow);
    const {
      prisma,
      transaction,
      topLevelQueryRaw,
      topLevelRefreshTokenCreate,
      topLevelRefreshTokenFindUnique,
      topLevelRefreshTokenUpdate,
      topLevelRefreshTokenUpdateMany,
    } = createFakePrisma({
      txQueryRaw,
      txRefreshTokenUpdateMany,
      txRefreshTokenCreate,
    });

    const repo = new PrismaRefreshTokenRepository(prisma);
    const result = await repo.rotate('token-old', newToken, revokedAt);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txQueryRaw).toHaveBeenCalledTimes(1);
    expect(txQueryRaw.mock.calls[0]?.[0]?.join('')).toContain('FOR SHARE');
    expect(txQueryRaw.mock.calls[0]?.[1]).toBe(newToken.userId);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledWith({
      where: { id: 'token-old', revokedAt: null },
      data: { revokedAt },
    });
    expect(txQueryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      txRefreshTokenUpdateMany.mock.invocationCallOrder[0]!,
    );
    expect(txRefreshTokenCreate).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenCreate).toHaveBeenCalledWith({
      data: {
        userId: newToken.userId,
        tokenHash: newToken.tokenHash,
        familyId: newToken.familyId,
        expiresAt: newToken.expiresAt,
      },
    });
    expect(txRefreshTokenUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      txRefreshTokenCreate.mock.invocationCallOrder[0]!,
    );
    expect(topLevelQueryRaw).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenCreate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenFindUnique).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      id: createdRow.id,
      userId: createdRow.userId,
      tokenHash: createdRow.tokenHash,
      familyId: createdRow.familyId,
      expiresAt: createdRow.expiresAt,
      revokedAt: createdRow.revokedAt,
      createdAt: createdRow.createdAt,
    });
  });

  it('locks user row FOR SHARE, revokes entire family, skips creation, and returns null when old token is already revoked', async () => {
    const txQueryRaw = vi.fn().mockResolvedValue([{ id: newToken.userId }]);
    const txRefreshTokenUpdateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 2 });
    const txRefreshTokenCreate = vi.fn();
    const {
      prisma,
      transaction,
      topLevelQueryRaw,
      topLevelRefreshTokenCreate,
      topLevelRefreshTokenFindUnique,
      topLevelRefreshTokenUpdate,
      topLevelRefreshTokenUpdateMany,
    } = createFakePrisma({
      txQueryRaw,
      txRefreshTokenUpdateMany,
      txRefreshTokenCreate,
    });

    const repo = new PrismaRefreshTokenRepository(prisma);
    const result = await repo.rotate('token-old', newToken, revokedAt);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txQueryRaw).toHaveBeenCalledTimes(1);
    expect(txQueryRaw.mock.calls[0]?.[0]?.join('')).toContain('FOR SHARE');
    expect(txQueryRaw.mock.calls[0]?.[1]).toBe(newToken.userId);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledTimes(2);
    expect(txRefreshTokenUpdateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'token-old', revokedAt: null },
      data: { revokedAt },
    });
    expect(txRefreshTokenUpdateMany).toHaveBeenNthCalledWith(2, {
      where: { familyId: newToken.familyId, revokedAt: null },
      data: { revokedAt },
    });
    expect(txQueryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      txRefreshTokenUpdateMany.mock.invocationCallOrder[0]!,
    );
    expect(txRefreshTokenCreate).not.toHaveBeenCalled();
    expect(topLevelQueryRaw).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenCreate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenFindUnique).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });
});
