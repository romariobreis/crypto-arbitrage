import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { type TokenServicePort } from '../domain/ports/token-service.port.js';
import { ALLOW_QUERY_TOKEN_KEY, JwtAuthGuard } from '../infra/http/jwt-auth.guard.js';

function createContext(opts: {
  url?: string;
  headers?: Record<string, string>;
  query?: Record<string, unknown>;
  allowQueryToken?: boolean;
}) {
  const request: Record<string, unknown> = {
    url: opts.url ?? '/v1/arbitrage',
    headers: opts.headers ?? {},
    query: opts.query ?? {},
  };

  const handler = () => {};
  class DummyController {}

  const reflector = {
    getAllAndOverride: vi.fn((key: string) =>
      key === ALLOW_QUERY_TOKEN_KEY ? Boolean(opts.allowQueryToken) : undefined,
    ),
  } as unknown as Reflector;

  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
    getHandler: () => handler,
    getClass: () => DummyController,
  } as unknown as ExecutionContext;

  return { context, request, reflector };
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
    const { context, request, reflector } = createContext({
      headers: { authorization: 'Bearer valid.jwt.token' },
    });

    const guard = new JwtAuthGuard(tokenService, reflector);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(tokenService.verifyAccessToken).toHaveBeenCalledWith('valid.jwt.token');
    expect(request['user']).toEqual({
      id: 'user-1',
      email: 'a@b.com',
      role: 'USER',
      exp: 1_800_000_000,
    });
  });

  it('rejects ?token= on routes without @AllowQueryToken even if path starts with /v1/arbitrage/stream', async () => {
    const tokenService = makeTokenService();
    const { context, reflector } = createContext({
      url: '/v1/arbitrage/stream-foo?token=secret',
      query: { token: 'secret' },
      allowQueryToken: false,
    });

    const guard = new JwtAuthGuard(tokenService, reflector);
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(tokenService.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('accepts ?token= on routes decorated with @AllowQueryToken', async () => {
    const tokenService = makeTokenService();
    const { context, reflector } = createContext({
      url: '/v1/arbitrage/stream?token=query-jwt',
      query: { token: 'query-jwt' },
      allowQueryToken: true,
    });

    const guard = new JwtAuthGuard(tokenService, reflector);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(tokenService.verifyAccessToken).toHaveBeenCalledWith('query-jwt');
  });

  it('rejects missing or invalid/expired tokens', async () => {
    const tokenService = makeTokenService({
      verifyAccessToken: vi.fn().mockRejectedValue(new Error('expired')),
    });
    const { context: noTokenCtx, reflector: r1 } = createContext({});
    await expect(new JwtAuthGuard(tokenService, r1).canActivate(noTokenCtx)).rejects.toThrow(
      UnauthorizedException,
    );

    const { context: badTokenCtx, reflector: r2 } = createContext({
      headers: { authorization: 'Bearer bad' },
    });
    await expect(new JwtAuthGuard(tokenService, r2).canActivate(badTokenCtx)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
