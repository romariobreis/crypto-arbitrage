import type {
  AuthResponse,
  ExchangeHealthResponse,
  ListArbitrageResponse,
  OpportunityDetailResponse,
  OrderBookResponse,
  PublicUser,
  SimulateProfitResponse,
  UsdtBrlRateResponse,
  UserPreferences,
} from './types.js';
import type { ExchangeId } from '@arb/domain';

const API_BASE_URL = (import.meta.env['VITE_API_BASE_URL'] as string | undefined) ?? '';

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<AuthResponse | null> | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(', ');
    if (typeof body.message === 'string') return body.message;
  } catch {
    // Ignore invalid JSON error bodies
  }
  return response.statusText || `HTTP ${response.status}`;
}

export async function refreshAccessSession(): Promise<AuthResponse | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const data = (await response.json()) as AuthResponse;
      inMemoryAccessToken = data.accessToken;
      return data;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: { retryOn401?: boolean; skipAuth?: boolean } = {},
): Promise<T> {
  const retryOn401 = options.retryOn401 ?? true;
  const headers = new Headers(init.headers);

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!options.skipAuth && inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && retryOn401 && !options.skipAuth) {
    const refreshed = await refreshAccessSession();
    if (refreshed) {
      headers.set('Authorization', `Bearer ${refreshed.accessToken}`);
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        headers,
        credentials: 'include',
      });
      if (!retryResponse.ok) {
        throw new ApiError(retryResponse.status, await parseErrorMessage(retryResponse));
      }
      if (retryResponse.status === 204) {
        return undefined as T;
      }
      return (await retryResponse.json()) as T;
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const apiClient = {
  async register(input: { name: string; email: string; password: string }): Promise<AuthResponse> {
    const res = await apiFetch<AuthResponse>(
      '/v1/auth/register',
      { method: 'POST', body: JSON.stringify(input) },
      { retryOn401: false, skipAuth: true },
    );
    setAccessToken(res.accessToken);
    return res;
  },

  async login(input: { email: string; password: string }): Promise<AuthResponse> {
    const res = await apiFetch<AuthResponse>(
      '/v1/auth/login',
      { method: 'POST', body: JSON.stringify(input) },
      { retryOn401: false, skipAuth: true },
    );
    setAccessToken(res.accessToken);
    return res;
  },

  async logout(): Promise<void> {
    try {
      await apiFetch<void>('/v1/auth/logout', { method: 'POST' }, { retryOn401: false });
    } finally {
      setAccessToken(null);
    }
  },

  getMe(): Promise<{ user: PublicUser }> {
    return apiFetch<{ user: PublicUser }>('/v1/auth/me');
  },

  getPreferences(): Promise<UserPreferences> {
    return apiFetch<UserPreferences>('/v1/users/me/preferences');
  },

  patchPreferences(input: Partial<UserPreferences>): Promise<UserPreferences> {
    return apiFetch<UserPreferences>('/v1/users/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  listArbitrage(
    params?: Record<string, string | number | boolean | undefined>,
  ): Promise<ListArbitrageResponse> {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') {
          qs.set(k, String(v));
        }
      }
    }
    const queryStr = qs.toString();
    return apiFetch<ListArbitrageResponse>(`/v1/arbitrage${queryStr ? `?${queryStr}` : ''}`);
  },

  getArbitrageDetail(id: string): Promise<OpportunityDetailResponse> {
    return apiFetch<OpportunityDetailResponse>(`/v1/arbitrage/${encodeURIComponent(id)}`);
  },

  getOrderBook(exchange: ExchangeId, pair: string): Promise<OrderBookResponse> {
    const qs = new URLSearchParams({ exchange, pair });
    return apiFetch<OrderBookResponse>(`/v1/book?${qs.toString()}`);
  },

  simulateProfit(opportunityId: string, investmentUsd: number): Promise<SimulateProfitResponse> {
    return apiFetch<SimulateProfitResponse>('/v1/calculator/simulate', {
      method: 'POST',
      body: JSON.stringify({ opportunityId, investmentUsd }),
    });
  },

  getExchangesHealth(): Promise<ExchangeHealthResponse> {
    return apiFetch<ExchangeHealthResponse>('/v1/health/exchanges');
  },

  getUsdtBrlRate(): Promise<UsdtBrlRateResponse> {
    return apiFetch<UsdtBrlRateResponse>('/v1/fx/usdt-brl');
  },

  buildStreamUrl(token: string): string {
    return `${API_BASE_URL}/v1/arbitrage/stream?token=${encodeURIComponent(token)}`;
  },

  getGoogleAuthUrl(): string {
    return `${API_BASE_URL}/v1/auth/google`;
  },
};
