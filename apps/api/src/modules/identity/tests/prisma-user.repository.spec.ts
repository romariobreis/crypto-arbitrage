import type { User as PrismaUser } from '@arb/database';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../common/database/prisma.service.js';
import { OAuthAccountConflictError, UserNotFoundError } from '../domain/errors/identity.errors.js';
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
  txQueryRaw?: ReturnType<typeof vi.fn>;
  txUserUpdateMany?: ReturnType<typeof vi.fn>;
  txUserFindUnique?: ReturnType<typeof vi.fn>;
  txUserFindUniqueOrThrow?: ReturnType<typeof vi.fn>;
  txRefreshTokenUpdateMany?: ReturnType<typeof vi.fn>;
}) {
  const tx = {
    $queryRaw: options?.txQueryRaw ?? vi.fn().mockResolvedValue([{ id: 'user-1' }]),
    user: {
      updateMany: options?.txUserUpdateMany ?? vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: options?.txUserFindUnique ?? vi.fn().mockResolvedValue(createPrismaUserRow()),
      findUniqueOrThrow:
        options?.txUserFindUniqueOrThrow ?? vi.fn().mockResolvedValue(createPrismaUserRow()),
    },
    refreshToken: {
      updateMany: options?.txRefreshTokenUpdateMany ?? vi.fn().mockResolvedValue({ count: 2 }),
    },
  };

  const topLevelQueryRaw = vi.fn();
  const topLevelUserUpdateMany = vi.fn();
  const topLevelUserFindUnique = vi.fn();
  const topLevelUserFindUniqueOrThrow = vi.fn();
  const topLevelRefreshTokenUpdateMany = vi.fn();
  const transaction = vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx));

  const prisma = {
    $transaction: transaction,
    $queryRaw: topLevelQueryRaw,
    user: {
      updateMany: topLevelUserUpdateMany,
      findUnique: topLevelUserFindUnique,
      findUniqueOrThrow: topLevelUserFindUniqueOrThrow,
    },
    refreshToken: { updateMany: topLevelRefreshTokenUpdateMany },
  } as unknown as PrismaService;

  return {
    prisma,
    tx,
    transaction,
    topLevelQueryRaw,
    topLevelUserUpdateMany,
    topLevelUserFindUnique,
    topLevelUserFindUniqueOrThrow,
    topLevelRefreshTokenUpdateMany,
  };
}

describe('PrismaUserRepository.linkGoogleAccount', () => {
  it('locks user row FOR UPDATE, updates user conditionally (clearing passwordHash, including truthy avatarUrl), revokes active refresh tokens, and returns linked user inside a single transaction', async () => {
    const linkedRow = createPrismaUserRow({ avatarUrl: 'https://example.com/new.png' });
    const txQueryRaw = vi.fn().mockResolvedValue([{ id: 'user-1' }]);
    const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txUserFindUniqueOrThrow = vi.fn().mockResolvedValue(linkedRow);
    const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 3 });
    const {
      prisma,
      transaction,
      topLevelQueryRaw,
      topLevelUserUpdateMany,
      topLevelUserFindUnique,
      topLevelUserFindUniqueOrThrow,
      topLevelRefreshTokenUpdateMany,
    } = createFakePrisma({
      txQueryRaw,
      txUserUpdateMany,
      txUserFindUniqueOrThrow,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);
    const result = await repo.linkGoogleAccount(
      'user-1',
      'google-sub-1',
      'https://example.com/new.png',
    );

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txQueryRaw).toHaveBeenCalledTimes(1);
    expect(txQueryRaw.mock.calls[0]?.[0]?.join('')).toContain('FOR UPDATE');
    expect(txQueryRaw.mock.calls[0]?.[1]).toBe('user-1');
    expect(txUserUpdateMany).toHaveBeenCalledTimes(1);
    expect(txUserUpdateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', googleId: null },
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
    expect(txUserFindUniqueOrThrow).toHaveBeenCalledTimes(1);
    expect(txUserFindUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    expect(txQueryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      txUserUpdateMany.mock.invocationCallOrder[0]!,
    );
    expect(txUserUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      txRefreshTokenUpdateMany.mock.invocationCallOrder[0]!,
    );
    expect(txRefreshTokenUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      txUserFindUniqueOrThrow.mock.invocationCallOrder[0]!,
    );
    expect(topLevelQueryRaw).not.toHaveBeenCalled();
    expect(topLevelUserUpdateMany).not.toHaveBeenCalled();
    expect(topLevelUserFindUnique).not.toHaveBeenCalled();
    expect(topLevelUserFindUniqueOrThrow).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      id: linkedRow.id,
      email: linkedRow.email,
      name: linkedRow.name,
      avatarUrl: linkedRow.avatarUrl,
      passwordHash: null,
      googleId: 'google-sub-1',
      role: linkedRow.role,
      createdAt: linkedRow.createdAt,
      updatedAt: linkedRow.updatedAt,
    });
  });

  it.each([null, undefined, ''])(
    'omits avatarUrl from user update when avatarUrl is %j',
    async (avatarUrl) => {
      const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
      const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
      const { prisma, transaction, topLevelUserUpdateMany, topLevelRefreshTokenUpdateMany } =
        createFakePrisma({ txUserUpdateMany, txRefreshTokenUpdateMany });

      const repo = new PrismaUserRepository(prisma);
      await repo.linkGoogleAccount('user-1', 'google-sub-1', avatarUrl);

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(txUserUpdateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', googleId: null },
        data: {
          googleId: 'google-sub-1',
          passwordHash: null,
        },
      });
      const updateCallArg = txUserUpdateMany.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect('avatarUrl' in updateCallArg.data).toBe(false);
      expect(txRefreshTokenUpdateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(topLevelUserUpdateMany).not.toHaveBeenCalled();
      expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
    },
  );

  it('skips refresh token revocation when tx.user.updateMany rejects', async () => {
    const dbError = new Error('user update failed');
    const txUserUpdateMany = vi.fn().mockRejectedValue(dbError);
    const txRefreshTokenUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const { prisma, transaction } = createFakePrisma({
      txUserUpdateMany,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toThrow(dbError);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txUserUpdateMany).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });

  it('propagates rejection when tx.refreshToken.updateMany fails so the transaction rolls back', async () => {
    const dbError = new Error('refresh token revocation failed');
    const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txRefreshTokenUpdateMany = vi.fn().mockRejectedValue(dbError);
    const { prisma, transaction, topLevelUserUpdateMany, topLevelRefreshTokenUpdateMany } =
      createFakePrisma({ txUserUpdateMany, txRefreshTokenUpdateMany });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toThrow(dbError);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txUserUpdateMany).toHaveBeenCalledTimes(1);
    expect(txRefreshTokenUpdateMany).toHaveBeenCalledTimes(1);
    expect(topLevelUserUpdateMany).not.toHaveBeenCalled();
    expect(topLevelRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });

  it('returns existing user without revoking tokens when count is 0 and googleId matches', async () => {
    const existingRow = createPrismaUserRow({ googleId: 'google-sub-1' });
    const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    const txUserFindUnique = vi.fn().mockResolvedValue(existingRow);
    const txRefreshTokenUpdateMany = vi.fn();
    const { prisma } = createFakePrisma({
      txUserUpdateMany,
      txUserFindUnique,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);
    const result = await repo.linkGoogleAccount('user-1', 'google-sub-1', null);

    expect(txUserFindUnique).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    expect(txRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(result.googleId).toBe('google-sub-1');
  });

  it('throws OAuthAccountConflictError without revoking tokens when count is 0 and googleId differs', async () => {
    const existingRow = createPrismaUserRow({ googleId: 'google-sub-other' });
    const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    const txUserFindUnique = vi.fn().mockResolvedValue(existingRow);
    const txRefreshTokenUpdateMany = vi.fn();
    const { prisma } = createFakePrisma({
      txUserUpdateMany,
      txUserFindUnique,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toBeInstanceOf(
      OAuthAccountConflictError,
    );
    expect(txUserFindUnique).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    expect(txRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });

  it('throws UserNotFoundError when count is 0 and user does not exist', async () => {
    const txUserUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    const txUserFindUnique = vi.fn().mockResolvedValue(null);
    const txRefreshTokenUpdateMany = vi.fn();
    const { prisma } = createFakePrisma({
      txUserUpdateMany,
      txUserFindUnique,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
    expect(txUserFindUnique).toHaveBeenCalledWith({ where: { id: 'user-1' } });
    expect(txRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });

  it('maps P2002 unique constraint error from tx.user.updateMany to OAuthAccountConflictError', async () => {
    const txUserUpdateMany = vi.fn().mockRejectedValue({ code: 'P2002' });
    const txRefreshTokenUpdateMany = vi.fn();
    const { prisma } = createFakePrisma({
      txUserUpdateMany,
      txRefreshTokenUpdateMany,
    });

    const repo = new PrismaUserRepository(prisma);

    await expect(repo.linkGoogleAccount('user-1', 'google-sub-1', null)).rejects.toBeInstanceOf(
      OAuthAccountConflictError,
    );
    expect(txRefreshTokenUpdateMany).not.toHaveBeenCalled();
  });
});
