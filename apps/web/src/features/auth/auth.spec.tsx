import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiClient,
  apiFetch,
  getAccessToken,
  onSessionExpired,
  refreshAccessSession,
  setAccessToken,
} from '../../shared/api/client.js';
import i18n from '../../shared/i18n/index.js';
import { AuthProvider } from './AuthContext.js';
import { AuthCallbackPage } from './AuthCallbackPage.js';
import { LoginPage } from './LoginPage.js';
import { RegisterPage } from './RegisterPage.js';

function createTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('Auth API client & pages', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    setAccessToken(null);
    localStorage.clear();
    await i18n.changeLanguage('pt-BR');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('retries once with refreshed token on 401 response', async () => {
    setAccessToken('expired-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-token',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await apiFetch<{ ok: boolean }>('/v1/arbitrage');
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('submits login credentials and navigates cleanly', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/v1/auth/refresh')) {
        return new Response(null, { status: 401 });
      }
      if (urlStr.includes('/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-123',
            user: { id: 'u1', email: 'u1@test.com', name: 'Alice', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (urlStr.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const user = userEvent.setup();

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <AuthProvider>
              <LoginPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await user.type(screen.getByTestId('login-email'), 'u1@test.com');
    await user.type(screen.getByTestId('login-password'), 'StrongPass123!');
    await user.click(screen.getByTestId('login-submit'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/login'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(screen.getByTestId('google-login-button')).toHaveAttribute(
      'href',
      apiClient.getGoogleAuthUrl(),
    );
  });

  it('submits registration form', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/v1/auth/refresh')) {
        return new Response(null, { status: 401 });
      }
      if (urlStr.includes('/v1/auth/register')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-reg',
            user: { id: 'u2', email: 'u2@test.com', name: 'Bob', role: 'USER' },
          }),
          { status: 201 },
        );
      }
      if (urlStr.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const user = userEvent.setup();

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <AuthProvider>
              <RegisterPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await user.type(screen.getByTestId('register-name'), 'Bob');
    await user.type(screen.getByTestId('register-email'), 'u2@test.com');
    await user.type(screen.getByTestId('register-password'), 'StrongPass123!');
    await user.click(screen.getByTestId('register-submit'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/register'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('handles AuthCallbackPage failure when refresh fails', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <AuthProvider>
              <AuthCallbackPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível concluir o login com Google.')).toBeInTheDocument();
    });
  });

  it('deduplicates concurrent 401 refreshes via singleflight and does not resurrect token after logout', async () => {
    setAccessToken('stale-jwt');
    let refreshCalls = 0;
    let resolveRefresh!: (resp: Response) => void;

    globalThis.fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/v1/auth/refresh')) {
        refreshCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        });
      }
      const headers = new Headers(init?.headers);
      if (headers.get('Authorization') === 'Bearer fresh-jwt') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }),
      );
    }) as unknown as typeof fetch;

    const p1 = apiFetch<{ ok: boolean }>('/v1/arbitrage');
    const p2 = apiFetch<{ ok: boolean }>('/v1/fx/usdt-brl');

    await waitFor(() => expect(refreshCalls).toBe(1));
    resolveRefresh(
      new Response(
        JSON.stringify({
          accessToken: 'fresh-jwt',
          user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
        }),
        { status: 200 },
      ),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(refreshCalls).toBe(1);

    // If logout happens while refresh is in-flight, stale token is discarded
    let resolveSecondRefresh!: (resp: Response) => void;
    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/v1/auth/refresh')) {
        return new Promise<Response>((resolve) => {
          resolveSecondRefresh = resolve;
        });
      }
      if (s.includes('/v1/auth/logout')) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 500 }));
    }) as unknown as typeof fetch;

    const pendingRefresh = refreshAccessSession();
    await apiClient.logout();
    resolveSecondRefresh(
      new Response(
        JSON.stringify({
          accessToken: 'resurrected-jwt',
          user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
        }),
        { status: 200 },
      ),
    );
    expect(await pendingRefresh).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it('emits onSessionExpired on 401 refresh failure but preserves token on 500 error', async () => {
    setAccessToken('existing-jwt');
    const expiredListener = vi.fn();
    const unsub = onSessionExpired(expiredListener);

    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    expect(await refreshAccessSession()).toBeNull();
    expect(getAccessToken()).toBe('existing-jwt');
    expect(expiredListener).not.toHaveBeenCalled();

    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;
    expect(await refreshAccessSession()).toBeNull();
    expect(getAccessToken()).toBeNull();
    expect(expiredListener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('displays localized message for known oauth_error codes without marking inputs invalid', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    const cases: Array<[string, string]> = [
      ['invalid_state', 'Sessão de login com Google expirada ou inválida. Tente entrar novamente.'],
      ['access_denied', 'Login com Google cancelado.'],
      [
        'provider_unavailable',
        'Não foi possível conectar ao Google no momento. Tente novamente em instantes.',
      ],
      ['account_conflict', 'Esta conta de e-mail já está vinculada a outro perfil Google.'],
      ['auth_failed', 'Não foi possível concluir o login com Google.'],
    ];

    for (const [code, expected] of cases) {
      const { unmount } = render(
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={createTestQueryClient()}>
            <MemoryRouter initialEntries={[`/login?oauth_error=${code}`]}>
              <AuthProvider>
                <LoginPage />
              </AuthProvider>
            </MemoryRouter>
          </QueryClientProvider>
        </I18nextProvider>,
      );

      expect(screen.getByRole('alert').textContent).toBe(expected);
      expect(screen.getByTestId('login-email')).toHaveAttribute('aria-invalid', 'false');
      expect(screen.getByTestId('login-email')).not.toHaveAttribute('aria-describedby');
      expect(screen.getByTestId('login-password')).toHaveAttribute('aria-invalid', 'false');
      expect(screen.getByTestId('login-password')).not.toHaveAttribute('aria-describedby');
      unmount();
    }
  });

  it('strips oauth_error from URL with REPLACE navigation while preserving sibling params', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    function LocationProbe() {
      const location = useLocation();
      const navType = useNavigationType();
      return (
        <>
          <div data-testid="loc-search">{location.search}</div>
          <div data-testid="loc-nav-type">{navType}</div>
        </>
      );
    }

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/login?foo=bar&oauth_error=access_denied']}>
            <AuthProvider>
              <LoginPage />
              <LocationProbe />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    expect(screen.getByRole('alert').textContent).toBe('Login com Google cancelado.');
    await waitFor(() => {
      expect(screen.getByTestId('loc-search').textContent).toBe('?foo=bar');
      expect(screen.getByTestId('loc-nav-type').textContent).toBe('REPLACE');
    });
  });

  it('re-translates oauth_error banner on locale change and clears it on successful submit', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt-ok',
            user: { id: 'u1', email: 'u1@test.com', name: 'Alice', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (urlStr.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'en', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 401 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const user = userEvent.setup();

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/login?oauth_error=provider_unavailable']}>
            <AuthProvider>
              <LoginPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    expect(screen.getByRole('alert').textContent).toBe(
      'Não foi possível conectar ao Google no momento. Tente novamente em instantes.',
    );

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not reach Google right now. Please try again shortly.',
    );

    const expiredListener = vi.fn();
    const unsub = onSessionExpired(expiredListener);
    try {
      await user.type(screen.getByTestId('login-email'), 'u1@test.com');
      await user.type(screen.getByTestId('login-password'), 'StrongPass123!');
      await user.click(screen.getByTestId('login-submit'));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining('/v1/auth/login'),
          expect.objectContaining({ method: 'POST' }),
        );
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining('/v1/users/me/preferences'),
          expect.anything(),
        );
        expect(getAccessToken()).toBe('jwt-ok');
        expect(expiredListener).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toBe('');
        expect(screen.getByTestId('login-submit')).not.toBeDisabled();
      });
    } finally {
      unsub();
    }
  });

  it('sets aria-invalid and aria-describedby on form login error', async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('/v1/auth/login')) {
        return new Response(JSON.stringify({ message: 'Credenciais inválidas' }), {
          status: 401,
        });
      }
      return new Response(null, { status: 401 });
    }) as unknown as typeof fetch;
    const user = userEvent.setup();

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/login']}>
            <AuthProvider>
              <LoginPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await user.type(screen.getByTestId('login-email'), 'u1@test.com');
    await user.type(screen.getByTestId('login-password'), 'wrongpass');
    await user.click(screen.getByTestId('login-submit'));
    await waitFor(() => {
      expect(screen.getByTestId('login-email')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('login-email')).toHaveAttribute('aria-describedby', 'auth-error');
      expect(screen.getByTestId('login-password')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('login-password')).toHaveAttribute(
        'aria-describedby',
        'auth-error',
      );
    });
  });

  it('rejects prototype keys and unknown oauth_error values using fallback message', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    for (const raw of [
      'evil%3Cscript%3E',
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
    ]) {
      const { unmount } = render(
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={createTestQueryClient()}>
            <MemoryRouter initialEntries={[`/login?oauth_error=${raw}`]}>
              <AuthProvider>
                <LoginPage />
              </AuthProvider>
            </MemoryRouter>
          </QueryClientProvider>
        </I18nextProvider>,
      );

      expect(screen.getByRole('alert').textContent).toBe(
        'Não foi possível concluir o login com Google.',
      );
      unmount();
    }
  });

  it('ignores empty oauth_error query parameter', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/login?oauth_error=']}>
            <AuthProvider>
              <LoginPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    expect(screen.getByRole('alert').textContent).toBe('');
  });
});
