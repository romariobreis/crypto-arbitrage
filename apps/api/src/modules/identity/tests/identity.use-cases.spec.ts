import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginWithGoogleUseCase } from '../application/use-cases/login-with-google.use-case.js';
import { LoginWithPasswordUseCase } from '../application/use-cases/login-with-password.use-case.js';
import { LogoutUseCase } from '../application/use-cases/logout.use-case.js';
import { RefreshSessionUseCase } from '../application/use-cases/refresh-session.use-case.js';
import { RegisterUserUseCase } from '../application/use-cases/register-user.use-case.js';
import { UpdatePreferencesUseCase } from '../application/use-cases/update-preferences.use-case.js';
import {
  EmailAlreadyExistsError,
  InvalidCredentialsError,
  InvalidRefreshTokenError,
  OAuthAccountConflictError,
  RefreshTokenReuseDetectedError,
  UserNotFoundError,
} from '../domain/errors/identity.errors.js';
import {
  FakePasswordHasher,
  FakeTokenService,
  InMemoryRefreshTokenRepository,
  InMemoryUserRepository,
} from './in-memory-ports.js';

describe('Identity Use Cases (unit)', () => {
  let userRepo: InMemoryUserRepository;
  let refreshRepo: InMemoryRefreshTokenRepository;
  let hasher: FakePasswordHasher;
  let tokenService: FakeTokenService;

  let registerUser: RegisterUserUseCase;
  let loginWithPassword: LoginWithPasswordUseCase;
  let loginWithGoogle: LoginWithGoogleUseCase;
  let refreshSession: RefreshSessionUseCase;
  let logoutUseCase: LogoutUseCase;
  let updatePreferences: UpdatePreferencesUseCase;

  beforeEach(() => {
    refreshRepo = new InMemoryRefreshTokenRepository();
    userRepo = new InMemoryUserRepository(refreshRepo);
    hasher = new FakePasswordHasher();
    tokenService = new FakeTokenService();

    registerUser = new RegisterUserUseCase(userRepo, refreshRepo, hasher, tokenService);
    loginWithPassword = new LoginWithPasswordUseCase(userRepo, refreshRepo, hasher, tokenService);
    loginWithGoogle = new LoginWithGoogleUseCase(userRepo, refreshRepo, tokenService);
    refreshSession = new RefreshSessionUseCase(userRepo, refreshRepo, tokenService);
    logoutUseCase = new LogoutUseCase(refreshRepo, tokenService);
    updatePreferences = new UpdatePreferencesUseCase(userRepo);
  });

  describe('RegisterUserUseCase', () => {
    it('registers a user, hashes password, creates default preferences, and issues session', async () => {
      const result = await registerUser.execute({
        email: '  Alice@Example.com ',
        name: ' Alice ',
        password: 'strong-password-123',
      });

      expect(result.user.email).toBe('alice@example.com');
      expect(result.user.name).toBe('Alice');
      expect('passwordHash' in result.user).toBe(false);
      expect(result.accessToken).toBeTruthy();
      expect(result.refreshToken).toBeTruthy();

      const prefs = await userRepo.findPreferencesByUserId(result.user.id);
      expect(prefs?.theme).toBe('dark');
      expect(prefs?.locale).toBe('pt-BR');
    });

    it('rejects duplicate email registration', async () => {
      await registerUser.execute({
        email: 'dup@example.com',
        name: 'First',
        password: 'password123',
      });

      await expect(
        registerUser.execute({
          email: 'DUP@example.com',
          name: 'Second',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(EmailAlreadyExistsError);
    });
  });

  describe('LoginWithPasswordUseCase', () => {
    it('authenticates valid user and returns tokens', async () => {
      await registerUser.execute({
        email: 'bob@example.com',
        name: 'Bob',
        password: 'password123',
      });

      const session = await loginWithPassword.execute({
        email: 'bob@example.com',
        password: 'password123',
      });

      expect(session.user.email).toBe('bob@example.com');
      expect(session.accessToken).toBeTruthy();
      expect(session.refreshToken).toBeTruthy();
    });

    it('rejects unknown email, Google-only user, and wrong password', async () => {
      await expect(
        loginWithPassword.execute({
          email: 'missing@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      await loginWithGoogle.execute({
        googleId: 'g-123',
        email: 'google-only@example.com',
        emailVerified: true,
        name: 'Google User',
      });

      await expect(
        loginWithPassword.execute({
          email: 'google-only@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      await registerUser.execute({
        email: 'charlie@example.com',
        name: 'Charlie',
        password: 'correct-password',
      });

      await expect(
        loginWithPassword.execute({
          email: 'charlie@example.com',
          password: 'wrong-password',
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });
  });

  describe('LoginWithGoogleUseCase', () => {
    it('creates a new user on first Google login and reuses it on subsequent logins', async () => {
      const first = await loginWithGoogle.execute({
        googleId: 'google-sub-1',
        email: 'new-google@example.com',
        emailVerified: true,
        name: 'New Google',
        avatarUrl: 'https://example.com/a.png',
      });

      const second = await loginWithGoogle.execute({
        googleId: 'google-sub-1',
        email: 'new-google@example.com',
        emailVerified: true,
        name: 'New Google',
      });

      expect(second.user.id).toBe(first.user.id);
      expect(second.user.avatarUrl).toBe('https://example.com/a.png');
    });

    it('links an existing email/password account when Google email is verified and clears passwordHash', async () => {
      const registered = await registerUser.execute({
        email: 'linked@example.com',
        name: 'Linked User',
        password: 'password123',
      });

      const googleSession = await loginWithGoogle.execute({
        googleId: 'google-sub-link',
        email: 'linked@example.com',
        emailVerified: true,
        name: 'Linked User',
        avatarUrl: 'https://example.com/avatar.jpg',
      });

      expect(googleSession.user.id).toBe(registered.user.id);
      const stored = await userRepo.findByGoogleId('google-sub-link');
      expect(stored?.id).toBe(registered.user.id);
      expect(stored?.passwordHash).toBeNull();

      // Pre-registered password must no longer work after Google account linking.
      await expect(
        loginWithPassword.execute({
          email: 'linked@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it('revokes all pre-existing refresh token families for the user on Google link without affecting other users', async () => {
      const registered = await registerUser.execute({
        email: 'revoke-on-link@example.com',
        name: 'Revoke Link',
        password: 'password123',
      });
      const secondPasswordLogin = await loginWithPassword.execute({
        email: 'revoke-on-link@example.com',
        password: 'password123',
      });
      const otherUser = await registerUser.execute({
        email: 'other-user@example.com',
        name: 'Other User',
        password: 'password123',
      });
      const preRevokedAt = new Date('2025-01-01T00:00:00.000Z');
      const preRevokedRaw = tokenService.generateOpaqueToken();
      const preRevokedHash = tokenService.hashOpaqueToken(preRevokedRaw);
      const preRevokedToken = await refreshRepo.create({
        userId: registered.user.id,
        tokenHash: preRevokedHash,
        familyId: 'fam-pre-revoked',
        expiresAt: new Date(Date.now() + 60_000),
      });
      await refreshRepo.revokeById(preRevokedToken.id, preRevokedAt);

      const googleSession = await loginWithGoogle.execute({
        googleId: 'google-sub-revoke',
        email: 'revoke-on-link@example.com',
        emailVerified: true,
        name: 'Revoke Link',
      });

      const preLinkToken1 = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(registered.refreshToken),
      );
      const preLinkToken2 = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(secondPasswordLogin.refreshToken),
      );
      const storedPreRevokedToken = await refreshRepo.findByTokenHash(preRevokedHash);
      const otherToken = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(otherUser.refreshToken),
      );
      const newGoogleToken = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(googleSession.refreshToken),
      );

      expect(preLinkToken1?.familyId).not.toBe(preLinkToken2?.familyId);
      expect(preLinkToken1?.revokedAt).not.toBeNull();
      expect(preLinkToken2?.revokedAt).not.toBeNull();
      expect(storedPreRevokedToken?.revokedAt).toEqual(preRevokedAt);
      expect(otherToken?.revokedAt).toBeNull();
      expect(newGoogleToken?.revokedAt).toBeNull();

      await expect(
        refreshSession.execute({ refreshToken: registered.refreshToken }),
      ).rejects.toBeInstanceOf(RefreshTokenReuseDetectedError);
      await expect(
        refreshSession.execute({ refreshToken: secondPasswordLogin.refreshToken }),
      ).rejects.toBeInstanceOf(RefreshTokenReuseDetectedError);

      await expect(
        refreshSession.execute({ refreshToken: otherUser.refreshToken }),
      ).resolves.toMatchObject({ user: { id: otherUser.user.id } });
      await expect(
        refreshSession.execute({ refreshToken: googleSession.refreshToken }),
      ).resolves.toMatchObject({ user: { id: registered.user.id } });
    });

    it('reuses existing user without calling linkGoogleAccount when findByGoogleId misses due to race', async () => {
      const existing = await loginWithGoogle.execute({
        googleId: 'google-sub-race',
        email: 'race@example.com',
        emailVerified: true,
        name: 'Race User',
      });

      const findByGoogleIdSpy = vi.spyOn(userRepo, 'findByGoogleId').mockResolvedValueOnce(null);
      const linkSpy = vi.spyOn(userRepo, 'linkGoogleAccount');

      const second = await loginWithGoogle.execute({
        googleId: 'google-sub-race',
        email: 'race@example.com',
        emailVerified: true,
        name: 'Race User',
      });

      expect(findByGoogleIdSpy).toHaveBeenCalledWith('google-sub-race');
      expect(linkSpy).not.toHaveBeenCalled();
      expect(second.user.id).toBe(existing.user.id);

      const storedExistingToken = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(existing.refreshToken),
      );
      expect(storedExistingToken?.revokedAt).toBeNull();
      await expect(
        refreshSession.execute({ refreshToken: existing.refreshToken }),
      ).resolves.toMatchObject({ user: { id: existing.user.id } });
    });

    it('throws OAuthAccountConflictError when email is already linked to a different Google account', async () => {
      await loginWithGoogle.execute({
        googleId: 'google-sub-original',
        email: 'conflict@example.com',
        emailVerified: true,
        name: 'Original Google User',
      });

      await expect(
        loginWithGoogle.execute({
          googleId: 'google-sub-other',
          email: 'conflict@example.com',
          emailVerified: true,
          name: 'Other Google User',
        }),
      ).rejects.toBeInstanceOf(OAuthAccountConflictError);
    });

    it('rejects unverified Google email', async () => {
      await expect(
        loginWithGoogle.execute({
          googleId: 'google-sub-unverified',
          email: 'unverified@example.com',
          emailVerified: false,
          name: 'Unverified',
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });
  });

  describe('RefreshSessionUseCase', () => {
    it('rotates refresh token and revokes the previous token', async () => {
      const initial = await registerUser.execute({
        email: 'rotate@example.com',
        name: 'Rotate',
        password: 'password123',
      });

      const rotated = await refreshSession.execute({
        refreshToken: initial.refreshToken,
      });

      expect(rotated.refreshToken).not.toBe(initial.refreshToken);
      expect(rotated.accessToken).toBeTruthy();

      const oldRecord = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(initial.refreshToken),
      );
      const newRecord = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(rotated.refreshToken),
      );

      expect(oldRecord?.revokedAt).not.toBeNull();
      expect(newRecord?.revokedAt).toBeNull();
      expect(newRecord?.familyId).toBe(oldRecord?.familyId);
    });

    it('detects refresh token reuse and revokes the entire token family', async () => {
      const initial = await registerUser.execute({
        email: 'reuse@example.com',
        name: 'Reuse',
        password: 'password123',
      });

      const rotated = await refreshSession.execute({
        refreshToken: initial.refreshToken,
      });

      await expect(
        refreshSession.execute({ refreshToken: initial.refreshToken }),
      ).rejects.toBeInstanceOf(RefreshTokenReuseDetectedError);

      // The newer token in the same family must now also be revoked.
      await expect(
        refreshSession.execute({ refreshToken: rotated.refreshToken }),
      ).rejects.toBeInstanceOf(RefreshTokenReuseDetectedError);
    });

    it('handles concurrent refresh attempts atomically: only 1 succeeds and the second triggers family revocation', async () => {
      const initial = await registerUser.execute({
        email: 'concurrent@example.com',
        name: 'Concurrent',
        password: 'password123',
      });

      const results = await Promise.allSettled([
        refreshSession.execute({ refreshToken: initial.refreshToken }),
        refreshSession.execute({ refreshToken: initial.refreshToken }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        RefreshTokenReuseDetectedError,
      );

      // The token issued by the winning refresh must also be revoked due to family revocation.
      const winningToken = (fulfilled[0] as PromiseFulfilledResult<{ refreshToken: string }>).value
        .refreshToken;
      await expect(refreshSession.execute({ refreshToken: winningToken })).rejects.toBeInstanceOf(
        RefreshTokenReuseDetectedError,
      );
    });

    it('rejects missing, unknown, and expired refresh tokens', async () => {
      await expect(refreshSession.execute({ refreshToken: '' })).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );

      await expect(
        refreshSession.execute({ refreshToken: 'unknown-token' }),
      ).rejects.toBeInstanceOf(InvalidRefreshTokenError);

      const user = await userRepo.createWithDefaultPreferences({
        email: 'expired@example.com',
        name: 'Expired',
        passwordHash: 'hashed:pass',
      });
      const rawExpired = tokenService.generateOpaqueToken();
      await refreshRepo.create({
        userId: user.id,
        tokenHash: tokenService.hashOpaqueToken(rawExpired),
        familyId: 'fam-expired',
        expiresAt: new Date(Date.now() - 10_000),
      });

      await expect(refreshSession.execute({ refreshToken: rawExpired })).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );
    });
  });

  describe('LogoutUseCase', () => {
    it('revokes active refresh token and ignores missing tokens', async () => {
      const session = await registerUser.execute({
        email: 'logout@example.com',
        name: 'Logout',
        password: 'password123',
      });

      await logoutUseCase.execute({ refreshToken: session.refreshToken });
      const stored = await refreshRepo.findByTokenHash(
        tokenService.hashOpaqueToken(session.refreshToken),
      );
      expect(stored?.revokedAt).not.toBeNull();

      await expect(logoutUseCase.execute({})).resolves.toBeUndefined();
    });
  });

  describe('UpdatePreferencesUseCase', () => {
    it('reads defaults and partially updates preferences', async () => {
      const session = await registerUser.execute({
        email: 'prefs@example.com',
        name: 'Prefs',
        password: 'password123',
      });

      const defaults = await updatePreferences.getForUser(session.user.id);
      expect(defaults.theme).toBe('dark');
      expect(defaults.locale).toBe('pt-BR');

      const updated = await updatePreferences.execute(session.user.id, {
        theme: 'light',
        disabledRoutes: ['binance:okx'],
        favoritePairs: ['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc'],
      });

      expect(updated.theme).toBe('light');
      expect(updated.locale).toBe('pt-BR');
      expect(updated.disabledRoutes).toEqual(['binance:okx']);
      expect(updated.favoritePairs).toEqual(['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc']);
    });

    it('throws UserNotFoundError for unknown user', async () => {
      await expect(updatePreferences.getForUser('non-existent')).rejects.toBeInstanceOf(
        UserNotFoundError,
      );

      await expect(
        updatePreferences.execute('non-existent', { theme: 'light' }),
      ).rejects.toBeInstanceOf(UserNotFoundError);
    });
  });
});
