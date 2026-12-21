import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleOAuthService } from '../infra/http/google-oauth.service.js';

describe('GoogleOAuthService (unit)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws ServiceUnavailableException when clientId or clientSecret is missing', async () => {
    const service = new GoogleOAuthService({
      clientId: '',
      clientSecret: '',
    });

    expect(() => service.buildAuthorizationUrl('state-1')).toThrow(ServiceUnavailableException);
    await expect(service.exchangeCodeForProfile('code-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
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
    expect(url.searchParams.get('state')).toBe('csrf-state');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
  });

  it('exchanges code for Google user profile', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'g-access-token' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: 'google-123',
            email: 'user@gmail.com',
            email_verified: true,
            name: 'Google User',
            picture: 'https://example.com/pic.png',
          }),
          { status: 200 },
        ),
      );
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
  });

  it('throws UnauthorizedException on failed token or profile responses', async () => {
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('bad', { status: 400 })));
    await expect(service.exchangeCodeForProfile('bad')).rejects.toThrow(UnauthorizedException);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 })),
    );
    await expect(service.exchangeCodeForProfile('no-token')).rejects.toThrow(UnauthorizedException);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'tok' }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(new Response('err', { status: 401 })),
    );
    await expect(service.exchangeCodeForProfile('bad-prof')).rejects.toThrow(UnauthorizedException);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'tok' }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ sub: '123' }), { status: 200 })),
    );
    await expect(service.exchangeCodeForProfile('incomplete')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('retries once on transient network error and succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'g-access-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: 'google-retry',
            email: 'retry@gmail.com',
            email_verified: true,
            name: 'Retry User',
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const profile = await service.exchangeCodeForProfile('auth-code');
    expect(profile.googleId).toBe('google-retry');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws ServiceUnavailableException when network fails on both attempts', async () => {
    const service = new GoogleOAuthService({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      retryDelayMs: 0,
    });

    const tokenFailMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', tokenFailMock);
    await expect(service.exchangeCodeForProfile('code-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(tokenFailMock).toHaveBeenCalledTimes(2);

    const profileFailMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'g-access-token' }), { status: 200 }),
      )
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', profileFailMock);
    await expect(service.exchangeCodeForProfile('code-2')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(profileFailMock).toHaveBeenCalledTimes(3);
  });
});
