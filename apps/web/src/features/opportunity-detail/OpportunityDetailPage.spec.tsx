import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldRetryQuery } from '../../app/providers.js';
import i18n from '../../shared/i18n/index.js';
import { AuthProvider } from '../auth/AuthContext.js';
import { OpportunityDetailPage } from './OpportunityDetailPage.js';

describe('OpportunityDetailPage 404 behavior', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders role="alert" not-found error, stops detail polling, and skips order-book fetches on 404', async () => {
    vi.useFakeTimers();

    const detailCalls: string[] = [];
    const bookCalls: string[] = [];

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/v1/arbitrage/')) {
        detailCalls.push(s);
        return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
      }
      if (s.includes('/v1/book')) {
        bookCalls.push(s);
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (s.includes('/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'jwt',
            user: { id: 'u1', email: 'a@b.com', name: 'Tester', role: 'USER' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/users/me/preferences')) {
        return new Response(
          JSON.stringify({ theme: 'dark', locale: 'pt-BR', disabledRoutes: [], favoritePairs: [] }),
          { status: 200 },
        );
      }
      if (s.includes('/v1/health/exchanges')) {
        return new Response(JSON.stringify({ generatedAtMs: Date.now(), exchanges: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: shouldRetryQuery,
        },
      },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter initialEntries={['/opportunities/EXPIRED-PAIR%3Aokx%3Agateio']}>
              <Routes>
                <Route path="/opportunities/:id" element={<OpportunityDetailPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('detail.notFound'));
    const initialDetailCalls = detailCalls.length;
    expect(initialDetailCalls).toBe(1);
    expect(bookCalls).toHaveLength(0);

    // Advance well past multiple 5s detail poll intervals and 10s order-book poll intervals
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(detailCalls.length).toBe(initialDetailCalls);
    expect(bookCalls).toHaveLength(0);
  });
});
