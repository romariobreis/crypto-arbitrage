import { Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleOAuthService } from '../infra/http/google-oauth.service.js';

function createPreConnectError(code: string): TypeError {
  const err = new TypeError('fetch failed');
  (err as unknown as { cause: { code: string } }).cause = { code };
  return err;
}

function createTokenResponse(accessToken = 'g-access-token'): Response {
  return new Response(JSON.stringify({ access_token: accessToken }), { status: 200 });
}

function createProfileResponse(overrides: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      sub: 'google-123',
      email: 'user@gmail.com',
      email_verified: true,
      name: 'Google User',
      picture: 'https://example.com/pic.png',
      ...overrides,
    }),
    { status: 200 },
  );
}

describe('GoogleOAuthService (unit)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('throws ServiceUnavailableException when clientId or clientSecret is missing', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const service = new GoogleOAuthService({
      clientId: '',
      clientSecret: '',
    });

    expect(() => service.buildAuthorizationUrl('state-1')).toThrow(ServiceUnavailableException);
    await expect(service.exchangeCodeForProfile('code-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it('builds Google OAuth2 authorization URL with state and callback', () => {
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      callbackUrl: 'http://localhost:3000/v1/auth/google/callback',
    });

    const url = new URL(service.buildAuthorizationUrl('csrf-state'));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/v1/auth/google/callback',
    );
    expect(url.searchParams.get('state')).toBe('csrf-state');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
  });

  it('exchanges code for Google user profile and passes AbortSignal', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    const profile = await service.exchangeCodeForProfile('auth-code');
    expect(profile).toEqual({
      googleId: 'google-123',
      email: 'user@gmail.com',
      emailVerified: true,
      name: 'Google User',
      avatarUrl: 'https://example.com/pic.png',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://oauth2.googleapis.com/token',
      expect.objectContaining({
        method: 'POST',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://openidconnect.googleapis.com/v1/userinfo',
      expect.objectContaining({
        headers: { Authorization: 'Bearer g-access-token' },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('does not retry non-2xx 400 token response and throws UnauthorizedException', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('bad', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('bad')).rejects.toThrow(UnauthorizedException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('HTTP 400'));
  });

  it('maps HTTP 503 and 429 responses to ServiceUnavailableException without retrying', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const token503 = vi.fn().mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', token503);
    await expect(service.exchangeCodeForProfile('code-503')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(token503).toHaveBeenCalledTimes(1);

    const profile429 = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }));
    vi.stubGlobal('fetch', profile429);
    await expect(service.exchangeCodeForProfile('code-429')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(profile429).toHaveBeenCalledTimes(2);
  });

  it('throws UnauthorizedException on missing access token, 401 userinfo, or incomplete profile', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 })),
    );
    await expect(service.exchangeCodeForProfile('no-token')).rejects.toThrow(UnauthorizedException);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(createTokenResponse('tok'))
        .mockResolvedValueOnce(new Response('err', { status: 401 })),
    );
    await expect(service.exchangeCodeForProfile('bad-prof')).rejects.toThrow(UnauthorizedException);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(createTokenResponse('tok'))
        .mockResolvedValueOnce(new Response(JSON.stringify({ sub: '123' }), { status: 200 })),
    );
    await expect(service.exchangeCodeForProfile('incomplete')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws ServiceUnavailableException on invalid JSON response body', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('not-json{', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    await expect(service.exchangeCodeForProfile('bad-json')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries POST /token once on pre-connect network error and succeeds', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(createPreConnectError('ENETUNREACH'))
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse({ sub: 'google-retry' }));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const profile = await service.exchangeCodeForProfile('auth-code');
    expect(profile).toEqual({
      googleId: 'google-retry',
      email: 'user@gmail.com',
      emailVerified: true,
      name: 'Google User',
      avatarUrl: 'https://example.com/pic.png',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry POST /token on TimeoutError or generic thrown error', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const fetchMock = vi.fn().mockRejectedValueOnce(timeoutErr);
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('timeout-code')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries GET /userinfo once on TimeoutError and succeeds', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse())
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce(createProfileResponse({ sub: 'google-userinfo-retry' }));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const profile = await service.exchangeCodeForProfile('auth-code');
    expect(profile.googleId).toBe('google-userinfo-retry');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws ServiceUnavailableException when GET /userinfo fails on both attempts', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse())
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('code-2')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('redacts clientSecret, code, and access_token from retry warning logs', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const secret = 'super-secret-oauth-value';
    const authCode = 'single-use-auth-code-xyz';
    const accessToken = 'ya29.sensitive-access-token';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse(accessToken))
      .mockRejectedValueOnce(new Error(`failed with ${secret} ${authCode} ${accessToken}`))
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: secret,
      retryDelayMs: 0,
    });

    await service.exchangeCodeForProfile(authCode);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain(authCode);
    expect(logged).not.toContain(accessToken);
    expect(logged).toContain('[redacted]');
  });

  it('honors positive retryDelayMs before retrying', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(createPreConnectError('EAI_AGAIN'))
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 250,
    });

    const promise = service.exchangeCodeForProfile('delayed-code');
    await vi.advanceTimersByTimeAsync(249);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
