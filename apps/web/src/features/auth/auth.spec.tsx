import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, apiFetch, setAccessToken } from '../../shared/api/client.js';
import i18n from '../../shared/i18n/index.js';
import { AuthProvider } from './AuthContext.js';
import { AuthCallbackPage } from './AuthCallbackPage.js';
import { LoginPage } from './LoginPage.js';
import { RegisterPage } from './RegisterPage.js';

describe('Auth API client & pages', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setAccessToken(null);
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
        <MemoryRouter>
          <AuthProvider>
            <LoginPage />
          </AuthProvider>
        </MemoryRouter>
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
        <MemoryRouter>
          <AuthProvider>
            <RegisterPage />
          </AuthProvider>
        </MemoryRouter>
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
        <MemoryRouter>
          <AuthProvider>
            <AuthCallbackPage />
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Não foi possível concluir o login com Google.')).toBeInTheDocument();
    });
  });
});
