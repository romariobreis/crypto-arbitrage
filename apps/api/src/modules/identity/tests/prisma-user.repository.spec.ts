import type { User as PrismaUser } from '@arb/database';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../common/database/prisma.service.js';
import { PrismaUserRepository } from '../infra/adapters/prisma-user.repository.js';

function createPrismaUserRow(overrides: Partial<PrismaUser> = {}): PrismaUser {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'user-1',
    email: 'user@example.com',
    name: 'Test User',
    avatarUrl: 'https://example.com/existing.png',
    passwordHash: null,
    googleId: 'google-sub-1',
    role: 'USER',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createFakePrisma(options?: {
  txUserUpdate?: ReturnType<typeof vi.fn>;
  txRefreshTokenUpdateMany?: ReturnType<typeof vi.fn>;
}) {
  const tx = {
    user: {
      update: options?.txUserUpdate ?? vi.fn().mockResolvedValue(createPrismaUserRow()),
    },
    refreshToken: {
      updateMany: options?.txRefreshTokenUpdateMany ?? vi.fn().mockResolvedValue({ count: 2 }),
    },
  };

  const topLevelUserUpdate = vi.fn();
  const topLevelRefreshTokenUpdateMany = vi.fn();
  const transaction = vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx));

  const prisma = {
    $transaction: transaction,
    user: { update: topLevelUserUpdate },
    refreshToken: { updateMany: topLevelRefreshTokenUpdateMany },
  } as unknown as PrismaService;

  return {
    prisma,
    tx,
    transaction,
    topLevelUserUpdate,
    topLevelRefreshTokenUpdateMany,
  };
}

describe('PrismaUserRepository.linkGoogleAccount', () => {
  it('updates user (clearing passwordHash, including truthy avatarUrl) and revokes active refresh tokens inside a single transaction', async () => {
    const updatedRow = createPrismaUserRow({ avatarUrl: 'https://example.com/new.png' });
    const txUserUpdate = vi.fn().mockResolvedValue(updatedRow);
    const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 3 });
    const { prisma, transaction, topLevelUserUpdate, topLevelRefreshTokenUpdateMany } =
      createFakePrisma({ txUserUpdate, txRefreshTokenUpdateMany });

    const repo = new PrismaUserRepository(prisma);
    const result = await repo.linkGoogleAccount(
      'user-1',
      'google-sub-1',
      'https://example.com/new.png',
    );

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txUserUpdate).toHaveBeenCalledTimes(1);
    expect(txUserUpdate).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        googleId: 'google-sub-1',
        passwordHash: null,
        avatarUrl: 'https://example.com/new.png',
      },
    });
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(topLevelUserUpdate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      id: updatedRow.id,
      email: updatedRow.email,
      name: updatedRow.name,
      avatarUrl: updatedRow.avatarUrl,
      passwordHash: null,
      googleId: 'google-sub-1',
      role: updatedRow.role,
      createdAt: updatedRow.createdAt,
      updatedAt: updatedRow.updatedAt,
    });
  });

  it.each([null, undefined])(
    'omits avatarUrl from user update when avatarUrl is %s',
    async (avatarUrl) => {
      const txUserUpdate = vi.fn().mockResolvedValue(createPrismaUserRow());
      const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
      const { prisma, transaction, topLevelUserUpdate, topLevelRefreshTokenUpdateMany } =
        createFakePrisma({ txUserUpdate, txRefreshTokenUpdateMany });

      const repo = new PrismaUserRepository(prisma);
      await repo.linkGoogleAccount('user-1', 'google-sub-1', avatarUrl);

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: {
          googleId: 'google-sub-1',
          passwordHash: null,
        },
      });
      const updateCallArg = txUserUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
      expect('avatarUrl' in updateCallArg.data).toBe(false);
      expect(txRefreshTokenUpdateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(topLevelUserUpdate).not.toHaveBeenCalled();
      expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    },
  );

  it('propagates rejection when tx.refreshToken.updateMany fails so the transaction rolls back', async () => {
    const dbError = new Error('refresh token revocation failed');
    const txUserUpdate = vi.fn().mockResolvedValue(createPrismaUserRow());
    const txRefreshTokenUpdateMany = vi.fn().mockRejectedValue(dbError);
    const { prisma, transaction, topLevelUserUpdate, topLevelRefreshTokenUpdateMany } =
      createFakePrisma({ txUserUpdate, txRefreshTokenUpdateMany });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toThrow(dbError);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txUserUpdate).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledTimes(1);
    expect(topLevelUserUpdate).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });
});
