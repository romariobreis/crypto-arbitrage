import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import { Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app.module.js';
import { PrismaService } from '../../../common/database/prisma.service.js';
import {
  InvalidCredentialsError,
  OAuthAccountConflictError,
} from '../domain/errors/identity.errors.js';
import { LoginWithGoogleUseCase } from '../application/use-cases/login-with-google.use-case.js';
import { GoogleOAuthService } from '../infra/http/google-oauth.service.js';

function extractCookie(
  setCookieHeader: string | string[] | undefined,
  name: string,
): { value: string; raw: string } | null {
  if (!setCookieHeader) {
    return null;
  }
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of cookies) {
    const [pair] = raw.split(';');
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) continue;
    const key = pair.slice(0, eqIndex).trim();
    const val = pair.slice(eqIndex + 1).trim();
    if (key === name) {
      return { value: val, raw };
    }
  }
  return null;
}

function expectOAuthStateCleared(
  res: {
    headers: { 'set-cookie'?: string | string[] | undefined };
  },
  { expectNoRefreshToken = true }: { expectNoRefreshToken?: boolean } = {},
): void {
  const cleared = extractCookie(res.headers['set-cookie'], 'oauth_state');
  expect(cleared).not.toBeNull();
  expect(cleared?.value).toBe('');
  expect(cleared?.raw).toMatch(/Path=\/v1\/auth\/google(?:;|$)/);
  expect(cleared?.raw).toContain('HttpOnly');
  expect(cleared?.raw).toContain('SameSite=Lax');
  expect(cleared?.raw).toMatch(/Max-Age=0(?:;|$)|Expires=Thu, 01 Jan 1970 00:00:00 GMT/i);
  if (expectNoRefreshToken) {
    expect(extractCookie(res.headers['set-cookie'], 'refreshToken')).toBeNull();
  }
}

describe('Identity HTTP + Prisma Integration', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  const runId = randomUUID().slice(0, 8);
  const testEmails: string[] = [];

  const mockGoogleProfile = {
    googleId: `google-${runId}`,
    email: `google-${runId}@example.com`,
    emailVerified: true,
    name: 'Google Integration User',
    avatarUrl: 'https://example.com/google.png',
  };

  beforeAll(async () => {
    process.env['DATABASE_URL'] ??=
      'postgresql://arb:arb@localhost:5433/crypto_arbitrage?schema=public';
    process.env['REDIS_URL'] ??= 'redis://localhost:6379';
    process.env['JWT_SECRET'] ??= 'test-jwt-secret-min-32-characters-long';
    process.env['FRONTEND_URL'] = 'http://localhost:5173';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GoogleOAuthService)
      .useValue({
        buildAuthorizationUrl: (state: string) =>
          `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
        exchangeCodeForProfile: async () => mockGoogleProfile,
      })
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.register(fastifyCookie);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    prisma = app.get(PrismaService);
    testEmails.push(mockGoogleProfile.email);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (prisma && testEmails.length > 0) {
      await prisma.user.deleteMany({
        where: { email: { in: testEmails } },
      });
    }
    await app.close();
  });

  it('registers, logs in, reads /me, rotates refresh token, and revokes family on reuse', async () => {
    const email = `user-${runId}@example.com`;
    testEmails.push(email);

    // 1. Validation error on invalid register payload
    const badReg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: 'not-an-email', name: 'A', password: '123' },
    });
    expect(badReg.statusCode).toBe(400);

    // 2. Register user
    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email,
        name: 'Test Trader',
        password: 'super-secret-password',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json<{
      user: Record<string, unknown>;
      accessToken: string;
    }>();
    expect(regBody.user['email']).toBe(email);
    expect(regBody.user['passwordHash']).toBeUndefined();
    expect((regBody as Record<string, unknown>)['refreshToken']).toBeUndefined();
    expect(regBody.accessToken).toBeTruthy();

    const regCookie = extractCookie(regRes.headers['set-cookie'], 'refreshToken');
    expect(regCookie).not.toBeNull();
    expect(regCookie?.raw).toContain('HttpOnly');

    // 3. Duplicate email -> 409
    const dupRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email,
        name: 'Test Trader',
        password: 'super-secret-password',
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // 4. Login with wrong password -> 401
    const badLogin = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'wrong-password' },
    });
    expect(badLogin.statusCode).toBe(401);

    // 5. Login with valid password -> 200
    const loginRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'super-secret-password' },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json<{ accessToken: string }>();
    const initialRefreshCookie = extractCookie(loginRes.headers['set-cookie'], 'refreshToken');
    expect(initialRefreshCookie?.value).toBeTruthy();

    // 6. GET /v1/auth/me without token -> 401, invalid token -> 401, valid token -> 200
    const meUnauth = await app.inject({ method: 'GET', url: '/v1/auth/me' });
    expect(meUnauth.statusCode).toBe(401);

    const meInvalid = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: 'Bearer invalid.jwt.token' },
    });
    expect(meInvalid.statusCode).toBe(401);

    const meEmpty = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: 'Bearer   ' },
    });
    expect(meEmpty.statusCode).toBe(401);

    const meRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${loginBody.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ user: { email: string } }>().user.email).toBe(email);

    // 7. Refresh without cookie -> 401
    const noCookieRefresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
    });
    expect(noCookieRefresh.statusCode).toBe(401);

    // 8. Refresh rotation
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: initialRefreshCookie!.value },
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotatedCookie = extractCookie(refreshRes.headers['set-cookie'], 'refreshToken');
    expect(rotatedCookie?.value).toBeTruthy();
    expect(rotatedCookie?.value).not.toBe(initialRefreshCookie!.value);

    // 9. Reuse detection: replaying the already-rotated initial token revokes the family
    const reuseRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: initialRefreshCookie!.value },
    });
    expect(reuseRes.statusCode).toBe(401);

    // The rotated token from the same family must now also fail with 401
    const compromisedRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: rotatedCookie!.value },
    });
    expect(compromisedRes.statusCode).toBe(401);
  });

  it('handles concurrent refresh requests atomically: 1 succeeds (200) and 1 triggers family revocation (401)', async () => {
    const email = `concurrent-${runId}@example.com`;
    testEmails.push(email);

    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Concurrent User', password: 'password1234' },
    });
    expect(regRes.statusCode).toBe(201);
    const initialCookie = extractCookie(regRes.headers['set-cookie'], 'refreshToken');
    expect(initialCookie).not.toBeNull();

    const [resA, resB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        cookies: { refreshToken: initialCookie!.value },
      }),
      app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        cookies: { refreshToken: initialCookie!.value },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    const winnerRes = resA.statusCode === 200 ? resA : resB;
    const winningCookie = extractCookie(winnerRes.headers['set-cookie'], 'refreshToken');
    expect(winningCookie?.value).toBeTruthy();

    // Family was revoked by the losing concurrent request, so the winning token must now return 401.
    const afterRevoke = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: winningCookie!.value },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it('handles logout and revokes refresh token', async () => {
    const email = `logout-${runId}@example.com`;
    testEmails.push(email);

    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Logout User', password: 'password1234' },
    });
    const { accessToken } = regRes.json<{ accessToken: string }>();
    const cookie = extractCookie(regRes.headers['set-cookie'], 'refreshToken');

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { authorization: `Bearer ${accessToken}` },
      cookies: { refreshToken: cookie!.value },
    });
    expect(logoutRes.statusCode).toBe(204);

    const refreshAfterLogout = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: cookie!.value },
    });
    expect(refreshAfterLogout.statusCode).toBe(401);
  });

  it('allows idempotent logout (204) without Authorization header and revokes/clears refreshToken cookie', async () => {
    const email = `logout-no-auth-${runId}@example.com`;
    testEmails.push(email);

    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Logout No Auth User', password: 'password1234' },
    });
    expect(regRes.statusCode).toBe(201);
    const cookie = extractCookie(regRes.headers['set-cookie'], 'refreshToken');
    expect(cookie?.value).toBeTruthy();

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      cookies: { refreshToken: cookie!.value },
    });
    expect(logoutRes.statusCode).toBe(204);
    const clearedCookie = extractCookie(logoutRes.headers['set-cookie'], 'refreshToken');
    expect(clearedCookie).not.toBeNull();
    expect(clearedCookie?.value).toBe('');

    const refreshAfterLogout = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: cookie!.value },
    });
    expect(refreshAfterLogout.statusCode).toBe(401);
  });

  it('completes Google OAuth2 flow and sets HttpOnly refresh cookie', async () => {
    const startRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/google',
    });
    expect(startRes.statusCode).toBe(302);
    const stateCookie = extractCookie(startRes.headers['set-cookie'], 'oauth_state');
    expect(stateCookie?.value).toBeTruthy();
    expect(stateCookie?.raw).toMatch(/Max-Age=600(?:;|$)/);
    expect(stateCookie?.raw).toContain('HttpOnly');
    expect(stateCookie?.raw).toContain('SameSite=Lax');
    expect(stateCookie?.raw).toContain('Path=/v1/auth/google');

    // Forged ?error=access_denied without valid state -> invalid_state and cookie NOT cleared
    const forgedError = await app.inject({
      method: 'GET',
      url: '/v1/auth/google/callback?error=access_denied',
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(forgedError.statusCode).toBe(302);
    expect(forgedError.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=invalid_state',
    );
    expect(extractCookie(forgedError.headers['set-cookie'], 'oauth_state')).toBeNull();
    expect(extractCookie(forgedError.headers['set-cookie'], 'refreshToken')).toBeNull();

    // Mismatched state -> 302 redirect to login with error code
    const badCallback = await app.inject({
      method: 'GET',
      url: '/v1/auth/google/callback?code=abc&state=wrong-state',
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(badCallback.statusCode).toBe(302);
    expect(badCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=invalid_state',
    );

    // Equal-length wrong state (exercises timingSafeEqual false branch) -> invalid_state, cookie NOT cleared
    const firstChar = stateCookie!.value[0] === 'a' ? 'b' : 'a';
    const equalLenWrongState = firstChar + stateCookie!.value.slice(1);
    const equalLenRes = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?error=access_denied&state=${equalLenWrongState}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(equalLenRes.statusCode).toBe(302);
    expect(equalLenRes.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=invalid_state',
    );
    expect(extractCookie(equalLenRes.headers['set-cookie'], 'oauth_state')).toBeNull();
    expect(extractCookie(equalLenRes.headers['set-cookie'], 'refreshToken')).toBeNull();

    // Missing cookie, empty state, duplicate state, overlong state -> invalid_state, cookie NOT cleared
    const invalidStateCases: Array<{ url: string; cookies?: Record<string, string> }> = [
      { url: `/v1/auth/google/callback?code=abc&state=${stateCookie!.value}` },
      {
        url: '/v1/auth/google/callback?code=abc&state=',
        cookies: { oauth_state: stateCookie!.value },
      },
      {
        url: '/v1/auth/google/callback?code=abc&state=a&state=b',
        cookies: { oauth_state: stateCookie!.value },
      },
      {
        url: `/v1/auth/google/callback?code=abc&state=${'a'.repeat(257)}`,
        cookies: { oauth_state: stateCookie!.value },
      },
    ];
    for (const reqOpts of invalidStateCases) {
      const res = await app.inject({ method: 'GET', ...reqOpts });
      expect(res.statusCode).toBe(302);
      expect(res.headers['location']).toBe('http://localhost:5173/login?oauth_error=invalid_state');
      expect(extractCookie(res.headers['set-cookie'], 'oauth_state')).toBeNull();
      expect(extractCookie(res.headers['set-cookie'], 'refreshToken')).toBeNull();
    }

    // Duplicate code param after valid state -> auth_failed
    const dupCode = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=a&code=b&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(dupCode.statusCode).toBe(302);
    expect(dupCode.headers['location']).toBe('http://localhost:5173/login?oauth_error=auth_failed');
    expectOAuthStateCleared(dupCode);

    // Duplicate error param after valid state -> auth_failed and clears oauth_state
    const dupError = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?error=access_denied&error=other&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(dupError.statusCode).toBe(302);
    expect(dupError.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=auth_failed',
    );
    expectOAuthStateCleared(dupError);

    // OAuth ?error=access_denied with valid state -> 302 access_denied and clears oauth_state
    const errorCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?error=access_denied&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(errorCallback.statusCode).toBe(302);
    expect(errorCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=access_denied',
    );
    expectOAuthStateCleared(errorCallback);

    // Non-access_denied OAuth error -> auth_failed
    const serverErrorCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?error=server_error&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(serverErrorCallback.statusCode).toBe(302);
    expect(serverErrorCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=auth_failed',
    );
    expectOAuthStateCleared(serverErrorCallback);

    // Empty error, empty code, overlong code, and missing code after valid state -> auth_failed
    const invalidCallbackParamUrls = [
      `/v1/auth/google/callback?error=&state=${stateCookie!.value}`,
      `/v1/auth/google/callback?code=&state=${stateCookie!.value}`,
      `/v1/auth/google/callback?code=${'x'.repeat(2049)}&state=${stateCookie!.value}`,
      `/v1/auth/google/callback?state=${stateCookie!.value}`,
    ];
    for (const url of invalidCallbackParamUrls) {
      const res = await app.inject({
        method: 'GET',
        url,
        cookies: { oauth_state: stateCookie!.value },
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers['location']).toBe('http://localhost:5173/login?oauth_error=auth_failed');
      expectOAuthStateCleared(res);
    }

    // Provider unavailable -> 302 redirect to login with error code and redacted warn log
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const unavailCode = 'secret-unavail-code-111';
    vi.spyOn(app.get(GoogleOAuthService), 'exchangeCodeForProfile').mockRejectedValueOnce(
      new ServiceUnavailableException(`unavailable ${unavailCode}`),
    );
    const unavailableCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=${unavailCode}&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(unavailableCallback.statusCode).toBe(302);
    expect(unavailableCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=provider_unavailable',
    );
    expectOAuthStateCleared(unavailableCallback);
    const unavailWarn = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(unavailWarn).not.toContain(unavailCode);
    expect(unavailWarn).toContain('[redacted]');

    // Account conflict -> account_conflict
    vi.spyOn(app.get(LoginWithGoogleUseCase), 'execute').mockRejectedValueOnce(
      new OAuthAccountConflictError(),
    );
    const conflictCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=valid-code&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(conflictCallback.statusCode).toBe(302);
    expect(conflictCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=account_conflict',
    );
    expectOAuthStateCleared(conflictCallback);

    // Unauthorized -> auth_failed with redacted warn log
    warnSpy.mockClear();
    const unauthCode = 'secret-unauth-code-222';
    vi.spyOn(app.get(GoogleOAuthService), 'exchangeCodeForProfile').mockRejectedValueOnce(
      new UnauthorizedException(`bad code ${unauthCode}`),
    );
    const unauthCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=${unauthCode}&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(unauthCallback.statusCode).toBe(302);
    expect(unauthCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=auth_failed',
    );
    expectOAuthStateCleared(unauthCallback);
    const unauthWarn = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(unauthWarn).not.toContain(unauthCode);
    expect(unauthWarn).toContain('[redacted]');

    // InvalidCredentialsError -> auth_failed with warning logged and no refreshToken
    warnSpy.mockClear();
    const invalidCredCode = 'secret-invalid-cred-333';
    vi.spyOn(app.get(LoginWithGoogleUseCase), 'execute').mockRejectedValueOnce(
      new InvalidCredentialsError(),
    );
    const invalidCredCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=${invalidCredCode}&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(invalidCredCallback.statusCode).toBe(302);
    expect(invalidCredCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=auth_failed',
    );
    expectOAuthStateCleared(invalidCredCallback);
    const invalidCredWarn = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(invalidCredWarn).toContain('Google OAuth rejected:');
    expect(invalidCredWarn).not.toContain(invalidCredCode);

    // Unexpected error -> logs sanitized error and redirects auth_failed
    const errorLogSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const secretCode = 'secret-oauth-code-999';
    vi.spyOn(app.get(GoogleOAuthService), 'exchangeCodeForProfile').mockRejectedValueOnce(
      new Error(`boom ${secretCode}`),
    );
    const unexpectedCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=${secretCode}&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(unexpectedCallback.statusCode).toBe(302);
    expect(unexpectedCallback.headers['location']).toBe(
      'http://localhost:5173/login?oauth_error=auth_failed',
    );
    expectOAuthStateCleared(unexpectedCallback);
    expect(errorLogSpy).toHaveBeenCalled();
    expect(String(errorLogSpy.mock.calls[0]?.[0])).not.toContain(secretCode);

    // Empty ?error= with valid code and state is ignored and completes OAuth flow
    const emptyErrorWithCode = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?error=&code=valid-code&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(emptyErrorWithCode.statusCode).toBe(302);
    expect(emptyErrorWithCode.headers['location']).toBe('http://localhost:5173/auth/callback');
    expectOAuthStateCleared(emptyErrorWithCode, { expectNoRefreshToken: false });
    const emptyErrorRefresh = extractCookie(
      emptyErrorWithCode.headers['set-cookie'],
      'refreshToken',
    );
    expect(emptyErrorRefresh?.value).toBeTruthy();

    // Valid callback -> 302 to frontend with refreshToken cookie
    const callbackRes = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=valid-code&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(callbackRes.statusCode).toBe(302);
    expect(callbackRes.headers['location']).toBe('http://localhost:5173/auth/callback');
    const refreshCookie = extractCookie(callbackRes.headers['set-cookie'], 'refreshToken');
    expect(refreshCookie?.value).toBeTruthy();
    expect(refreshCookie?.raw).toContain('HttpOnly');

    // Second Google login hits findByGoogleId
    const secondStart = await app.inject({
      method: 'GET',
      url: '/v1/auth/google',
    });
    const secondState = extractCookie(secondStart.headers['set-cookie'], 'oauth_state');
    const secondCallback = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=valid-code&state=${secondState!.value}`,
      cookies: { oauth_state: secondState!.value },
    });
    expect(secondCallback.statusCode).toBe(302);
  });

  it('atomically revokes all existing refresh token families when linking a Google account', async () => {
    const email = `link-revoke-${runId}@example.com`;
    const otherEmail = `link-other-${runId}@example.com`;
    testEmails.push(email, otherEmail);

    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Password User', password: 'password1234' },
    });
    expect(regRes.statusCode).toBe(201);
    const userId = regRes.json<{ user: { id: string } }>().user.id;

    const otherRegRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: otherEmail, name: 'Other User', password: 'password1234' },
    });
    expect(otherRegRes.statusCode).toBe(201);
    const otherUserId = otherRegRes.json<{ user: { id: string } }>().user.id;
    const otherCookie = extractCookie(otherRegRes.headers['set-cookie'], 'refreshToken');
    expect(otherCookie?.value).toBeTruthy();

    const preRevokedAt = new Date('2025-01-01T00:00:00.000Z');
    const preRevokedToken = await prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: `pre-revoked-${runId}`,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        revokedAt: preRevokedAt,
      },
    });

    const loginA = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'password1234' },
    });
    const loginB = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'password1234' },
    });
    expect(loginA.statusCode).toBe(200);
    expect(loginB.statusCode).toBe(200);

    const regCookie = extractCookie(regRes.headers['set-cookie'], 'refreshToken');
    const cookieA = extractCookie(loginA.headers['set-cookie'], 'refreshToken');
    const cookieB = extractCookie(loginB.headers['set-cookie'], 'refreshToken');
    expect(regCookie?.value).toBeTruthy();
    expect(cookieA?.value).toBeTruthy();
    expect(cookieB?.value).toBeTruthy();
    expect(cookieA!.value).not.toBe(cookieB!.value);

    const preLinkTokens = await prisma.refreshToken.findMany({ where: { userId } });
    const preLinkIds = new Set(preLinkTokens.map((t) => t.id));
    expect(preLinkTokens).toHaveLength(4);
    expect(new Set(preLinkTokens.map((t) => t.familyId)).size).toBe(4);
    expect(preLinkTokens.filter((t) => t.revokedAt === null)).toHaveLength(3);

    const startRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/google',
    });
    expect(startRes.statusCode).toBe(302);
    const stateCookie = extractCookie(startRes.headers['set-cookie'], 'oauth_state');
    expect(stateCookie?.value).toBeTruthy();

    const expectedGoogleId = `google-link-${runId}`;
    const expectedAvatarUrl = 'https://example.com/linked.png';
    vi.spyOn(app.get(GoogleOAuthService), 'exchangeCodeForProfile').mockResolvedValueOnce({
      googleId: expectedGoogleId,
      email,
      emailVerified: true,
      name: 'Linked User',
      avatarUrl: expectedAvatarUrl,
    });

    const callbackRes = await app.inject({
      method: 'GET',
      url: `/v1/auth/google/callback?code=link-code&state=${stateCookie!.value}`,
      cookies: { oauth_state: stateCookie!.value },
    });
    expect(callbackRes.statusCode).toBe(302);
    expect(callbackRes.headers['location']).toBe('http://localhost:5173/auth/callback');
    expectOAuthStateCleared(callbackRes, { expectNoRefreshToken: false });
    const cookieGoogle = extractCookie(callbackRes.headers['set-cookie'], 'refreshToken');
    expect(cookieGoogle?.value).toBeTruthy();

    const linkedUser = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(linkedUser.passwordHash).toBeNull();
    expect(linkedUser.googleId).toBe(expectedGoogleId);
    expect(linkedUser.avatarUrl).toBe(expectedAvatarUrl);

    const allTokens = await prisma.refreshToken.findMany({ where: { userId } });
    const revokedPreLink = allTokens.filter((t) => preLinkIds.has(t.id));
    const postLinkTokens = allTokens.filter((t) => !preLinkIds.has(t.id));
    expect(revokedPreLink).toHaveLength(4);
    expect(revokedPreLink.every((t) => t.revokedAt !== null)).toBe(true);
    const persistedPreRevoked = revokedPreLink.find((t) => t.id === preRevokedToken.id);
    expect(persistedPreRevoked?.revokedAt).toEqual(preRevokedAt);
    expect(postLinkTokens).toHaveLength(1);
    expect(postLinkTokens[0]?.revokedAt).toBeNull();

    const otherUserTokens = await prisma.refreshToken.findMany({ where: { userId: otherUserId } });
    expect(otherUserTokens).toHaveLength(1);
    expect(otherUserTokens[0]?.revokedAt).toBeNull();

    const refreshReg = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: regCookie!.value },
    });
    const refreshA = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: cookieA!.value },
    });
    const refreshB = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: cookieB!.value },
    });
    expect(refreshReg.statusCode).toBe(401);
    expect(refreshA.statusCode).toBe(401);
    expect(refreshB.statusCode).toBe(401);

    const oldPasswordLogin = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'password1234' },
    });
    expect(oldPasswordLogin.statusCode).toBe(401);

    const refreshGoogle = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: cookieGoogle!.value },
    });
    expect(refreshGoogle.statusCode).toBe(200);

    const refreshOther = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: { refreshToken: otherCookie!.value },
    });
    expect(refreshOther.statusCode).toBe(200);
  });

  it('reads and partially updates user preferences in PostgreSQL', async () => {
    const email = `prefs-${runId}@example.com`;
    testEmails.push(email);

    const regRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Prefs User', password: 'password1234' },
    });
    const { accessToken } = regRes.json<{ accessToken: string }>();

    // Unauthenticated -> 401
    const unauth = await app.inject({
      method: 'GET',
      url: '/v1/users/me/preferences',
    });
    expect(unauth.statusCode).toBe(401);

    // Default preferences
    const getRes = await app.inject({
      method: 'GET',
      url: '/v1/users/me/preferences',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json()).toMatchObject({
      theme: 'dark',
      locale: 'pt-BR',
      disabledRoutes: [],
      favoritePairs: [],
    });

    // Invalid payload -> 400
    const invalidPatch = await app.inject({
      method: 'PATCH',
      url: '/v1/users/me/preferences',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        theme: 'neon',
        disabledRoutes: ['invalid-route'],
        favoritePairs: ['btc_usdt'],
      },
    });
    expect(invalidPatch.statusCode).toBe(400);

    for (const badFavorite of ['ENS-USDT:okx:okx', 'ENS-USDT', 'btc_usdt']) {
      const badFavRes = await app.inject({
        method: 'PATCH',
        url: '/v1/users/me/preferences',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { favoritePairs: [badFavorite] },
      });
      expect(badFavRes.statusCode, `expected 400 for "${badFavorite}"`).toBe(400);
    }

    // Valid partial update
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/v1/users/me/preferences',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        theme: 'light',
        locale: 'en',
        disabledRoutes: ['binance:okx', 'kraken:mexc'],
        favoritePairs: ['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc'],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toMatchObject({
      theme: 'light',
      locale: 'en',
      disabledRoutes: ['binance:okx', 'kraken:mexc'],
      favoritePairs: ['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc'],
    });

    // Verify persisted on subsequent GET
    const getAfter = await app.inject({
      method: 'GET',
      url: '/v1/users/me/preferences',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(getAfter.statusCode).toBe(200);
    expect(getAfter.json()).toMatchObject({
      theme: 'light',
      locale: 'en',
      disabledRoutes: ['binance:okx', 'kraken:mexc'],
      favoritePairs: ['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc'],
    });

    // Partial update with only one field leaves others intact
    const singlePatch = await app.inject({
      method: 'PATCH',
      url: '/v1/users/me/preferences',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { theme: 'dark' },
    });
    expect(singlePatch.statusCode).toBe(200);
    expect(singlePatch.json()).toMatchObject({
      theme: 'dark',
      locale: 'en',
      disabledRoutes: ['binance:okx', 'kraken:mexc'],
      favoritePairs: ['BTC-USDT:binance:okx', 'ETH-USDT:kraken:mexc'],
    });
  });
});
