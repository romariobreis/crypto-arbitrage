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

  it('throws ServiceUnavailableException on invalid JSON response without logging raw body snippet', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response('{"access_token":"ya29.truncated-secret', {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    await expect(service.exchangeCodeForProfile('bad-json')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).toContain('SyntaxError');
    expect(logged).toContain('HTTP 200');
    expect(logged).toContain('content-type=application/json');
    expect(logged).not.toContain('ya29.truncated-secret');
  });

  it('throws ServiceUnavailableException when GET /userinfo returns invalid JSON without retrying', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(
        new Response('not-valid-json', {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('bad-userinfo-json')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).toContain('userinfo');
    expect(logged).toContain('SyntaxError');
  });

  it('logs content-type=unknown when invalid JSON response omits content-type header', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const responseWithoutContentType = {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValueOnce(responseWithoutContentType);
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    await expect(service.exchangeCodeForProfile('missing-ct')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).toContain('content-type=unknown');
  });

  it('logs UnknownError and suppresses message when response.json() throws a non-Error value', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const responseThrowingString = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => {
        throw 'raw-boom-string';
      },
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValueOnce(responseThrowingString);
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    await expect(service.exchangeCodeForProfile('non-error-json')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).toContain('UnknownError');
    expect(logged).not.toContain('raw-boom-string');
  });

  it('never leaks unquoted token content from SyntaxError.message on invalid JSON POST /token', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const mockResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => {
        throw new SyntaxError("Unexpected token 'y', ya29.unquoted_secret_token is not valid JSON");
      },
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValueOnce(mockResponse);
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    await expect(service.exchangeCodeForProfile('unquoted-json')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls.map((args) => String(args[0])).join('\n');
    expect(logged).toContain('SyntaxError');
    expect(logged).not.toContain('ya29.unquoted_secret_token');
  });

  it.each(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'])(
    'retries POST /token once on pre-connect cause code %s and succeeds',
    async (code) => {
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(createPreConnectError(code))
        .mockResolvedValueOnce(createTokenResponse())
        .mockResolvedValueOnce(createProfileResponse({ sub: `google-${code}` }));
      vi.stubGlobal('fetch', fetchMock);

      const service = new GoogleOAuthService({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        retryDelayMs: 0,
      });

      const profile = await service.exchangeCodeForProfile('auth-code');
      expect(profile.googleId).toBe(`google-${code}`);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    },
  );

  it('retries POST /token on direct error code, all-pre-connect AggregateError, and nested cause <= 5', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const directErr = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
    const fetchDirect = vi
      .fn()
      .mockRejectedValueOnce(directErr)
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchDirect);
    await service.exchangeCodeForProfile('code-direct');
    expect(fetchDirect).toHaveBeenCalledTimes(3);

    const aggAllPreConnect = new AggregateError(
      [createPreConnectError('ENETUNREACH'), createPreConnectError('ECONNREFUSED')],
      'all failed',
    );
    const fetchAgg = vi
      .fn()
      .mockRejectedValueOnce(aggAllPreConnect)
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchAgg);
    await service.exchangeCodeForProfile('code-agg');
    expect(fetchAgg).toHaveBeenCalledTimes(3);

    let nested: unknown = { code: 'ENOTFOUND' };
    for (let i = 0; i < 5; i++) {
      nested = { cause: nested };
    }
    const fetchNested = vi
      .fn()
      .mockRejectedValueOnce(nested)
      .mockResolvedValueOnce(createTokenResponse())
      .mockResolvedValueOnce(createProfileResponse());
    vi.stubGlobal('fetch', fetchNested);
    await service.exchangeCodeForProfile('code-nested');
    expect(fetchNested).toHaveBeenCalledTimes(3);
  });

  it('stops retrying POST /token after 2 attempts on persistent pre-connect failure', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(createPreConnectError('ENETUNREACH'));
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('persistent-fail')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ECONNRESET', Object.assign(new TypeError('reset'), { cause: { code: 'ECONNRESET' } })],
    ['ETIMEDOUT', Object.assign(new TypeError('timed out'), { cause: { code: 'ETIMEDOUT' } })],
    [
      'UND_ERR_CONNECT_TIMEOUT',
      Object.assign(new TypeError('connect timeout'), {
        cause: { code: 'UND_ERR_CONNECT_TIMEOUT' },
      }),
    ],
    ['TimeoutError', new DOMException('timeout', 'TimeoutError')],
    ['AbortError', new DOMException('aborted', 'AbortError')],
    ['generic TypeError', new TypeError('fetch failed')],
    [
      'mixed AggregateError',
      new AggregateError(
        [
          createPreConnectError('ENETUNREACH'),
          Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
        ],
        'mixed',
      ),
    ],
    ['empty AggregateError', new AggregateError([], 'empty')],
    [
      'nested cause depth > 5',
      {
        cause: {
          cause: { cause: { cause: { cause: { cause: { code: 'ENOTFOUND' } } } } },
        },
      },
    ],
    ['null error', null],
  ])('does not retry POST /token on non-pre-connect error: %s', async (_label, err) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValueOnce(err);
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    await expect(service.exchangeCodeForProfile('no-retry-code')).rejects.toThrow(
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
