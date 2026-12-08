import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { type TokenServicePort } from '../domain/ports/token-service.port.js';
import { JwtAuthGuard } from '../infra/http/jwt-auth.guard.js';

function createContext(opts: {
  url?: string;
  headers?: Record<string, string>;
  query?: Record<string, unknown>;
}) {
  const request: Record<string, unknown> = {
    url: opts.url ?? '/v1/arbitrage',
    headers: opts.headers ?? {},
    query: opts.query ?? {},
  };

  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('JwtAuthGuard', () => {
  const makeTokenService = (overrides: Partial<TokenServicePort> = {}): TokenServicePort => ({
    signAccessToken: vi.fn(),
    verifyAccessToken: vi.fn().mockResolvedValue({
      sub: 'user-1',
      email: 'a@b.com',
      role: 'USER',
      exp: 1_800_000_000,
    }),
    generateOpaqueToken: vi.fn(),
    hashOpaqueToken: vi.fn(),
    ...overrides,
  });

  it('accepts valid Bearer token and populates user including exp', async () => {
    const tokenService = makeTokenService();
    const { context, request } = createContext({
      headers: { authorization: 'Bearer valid.jwt.token' },
    });

    const guard = new JwtAuthGuard(tokenService);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(tokenService.verifyAccessToken).toHaveBeenCalledWith('valid.jwt.token');
    expect(request['user']).toEqual({
      id: 'user-1',
      email: 'a@b.com',
      role: 'USER',
      exp: 1_800_000_000,
    });
  });

  it('rejects ?token= query parameter without Authorization Bearer header', async () => {
    const tokenService = makeTokenService();
    const { context } = createContext({
      url: '/v1/arbitrage/stream?token=query-jwt',
      query: { token: 'query-jwt' },
    });

    const guard = new JwtAuthGuard(tokenService);
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(tokenService.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects missing or invalid/expired tokens', async () => {
    const tokenService = makeTokenService({
      verifyAccessToken: vi.fn().mockRejectedValue(new Error('expired')),
    });
    const { context: noTokenCtx } = createContext({});
    await expect(new JwtAuthGuard(tokenService).canActivate(noTokenCtx)).rejects.toThrow(
      UnauthorizedException,
    );

    const { context: badTokenCtx } = createContext({
      headers: { authorization: 'Bearer bad' },
    });
    await expect(new JwtAuthGuard(tokenService).canActivate(badTokenCtx)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
