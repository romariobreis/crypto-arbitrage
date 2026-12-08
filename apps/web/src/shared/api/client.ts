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
let authGeneration = 0;
const sessionExpiredListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function emitSessionExpired(): void {
  for (const listener of sessionExpiredListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors during session cleanup
    }
  }
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  if (token === null) {
    authGeneration += 1;
  }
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

function formatFieldErrors(errors: unknown): string | null {
  if (!errors) return null;
  if (Array.isArray(errors)) {
    const parts = errors
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const record = item as { path?: unknown; field?: unknown; message?: unknown };
          const msg = typeof record.message === 'string' ? record.message : null;
          if (!msg) return null;
          const pathVal = Array.isArray(record.path)
            ? record.path.join('.')
            : typeof record.field === 'string'
              ? record.field
              : '';
          return pathVal ? `${pathVal}: ${msg}` : msg;
        }
        return null;
      })
      .filter((v): v is string => Boolean(v));
    return parts.length > 0 ? parts.join('; ') : null;
  }
  if (typeof errors === 'object') {
    const parts: string[] = [];
    for (const [field, val] of Object.entries(errors as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        const msgs = val.filter((v): v is string => typeof v === 'string' && v.length > 0);
        if (msgs.length > 0) parts.push(`${field}: ${msgs.join(', ')}`);
      } else if (typeof val === 'string' && val.length > 0) {
        parts.push(`${field}: ${val}`);
      }
    }
    return parts.length > 0 ? parts.join('; ') : null;
  }
  return null;
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string | string[];
      errors?: unknown;
    };
    const fieldErrors = formatFieldErrors(body.errors);
    if (fieldErrors) return fieldErrors;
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

  const gen = authGeneration;
  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (gen !== authGeneration) {
        return null;
      }
      if (response.status === 401 || response.status === 403) {
        inMemoryAccessToken = null;
        emitSessionExpired();
        return null;
      }
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as AuthResponse;
      if (gen !== authGeneration) {
        return null;
      }
      inMemoryAccessToken = data.accessToken;
      return data;
    } catch {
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
  const usedToken = inMemoryAccessToken;

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!options.skipAuth && usedToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${usedToken}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && retryOn401 && !options.skipAuth) {
    let nextToken: string | null = null;
    if (inMemoryAccessToken && inMemoryAccessToken !== usedToken) {
      nextToken = inMemoryAccessToken;
    } else {
      const refreshed = await refreshAccessSession();
      nextToken = refreshed?.accessToken ?? null;
    }

    if (nextToken) {
      headers.set('Authorization', `Bearer ${nextToken}`);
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
    authGeneration += 1;
    const res = await apiFetch<AuthResponse>(
      '/v1/auth/register',
      { method: 'POST', body: JSON.stringify(input) },
      { retryOn401: false, skipAuth: true },
    );
    authGeneration += 1;
    setAccessToken(res.accessToken);
    return res;
  },

  async login(input: { email: string; password: string }): Promise<AuthResponse> {
    authGeneration += 1;
    const res = await apiFetch<AuthResponse>(
      '/v1/auth/login',
      { method: 'POST', body: JSON.stringify(input) },
      { retryOn401: false, skipAuth: true },
    );
    authGeneration += 1;
    setAccessToken(res.accessToken);
    return res;
  },

  async logout(): Promise<void> {
    authGeneration += 1;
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

  simulateProfit(
    opportunityId: string,
    investmentUsd: number,
    signal?: AbortSignal,
  ): Promise<SimulateProfitResponse> {
    return apiFetch<SimulateProfitResponse>('/v1/calculator/simulate', {
      method: 'POST',
      body: JSON.stringify({ opportunityId, investmentUsd }),
      signal,
    });
  },

  getExchangesHealth(): Promise<ExchangeHealthResponse> {
    return apiFetch<ExchangeHealthResponse>('/v1/health/exchanges');
  },

  getUsdtBrlRate(): Promise<UsdtBrlRateResponse> {
    return apiFetch<UsdtBrlRateResponse>('/v1/fx/usdt-brl');
  },

  getStreamUrl(): string {
    return `${API_BASE_URL}/v1/arbitrage/stream`;
  },

  getGoogleAuthUrl(): string {
    return `${API_BASE_URL}/v1/auth/google`;
  },
};
