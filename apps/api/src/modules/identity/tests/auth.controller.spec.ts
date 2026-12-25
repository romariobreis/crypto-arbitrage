import { HttpStatus } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { LoginWithGoogleUseCase } from '../application/use-cases/login-with-google.use-case.js';
import type { LoginWithPasswordUseCase } from '../application/use-cases/login-with-password.use-case.js';
import type { LogoutUseCase } from '../application/use-cases/logout.use-case.js';
import type { RefreshSessionUseCase } from '../application/use-cases/refresh-session.use-case.js';
import type { RegisterUserUseCase } from '../application/use-cases/register-user.use-case.js';
import type { UserRepositoryPort } from '../domain/ports/user-repository.port.js';
import { AuthController } from '../infra/http/auth.controller.js';
import type { GoogleOAuthService } from '../infra/http/google-oauth.service.js';

function createController(): AuthController {
  return new AuthController(
    {} as unknown as RegisterUserUseCase,
    {} as unknown as LoginWithPasswordUseCase,
    {} as unknown as LoginWithGoogleUseCase,
    {} as unknown as RefreshSessionUseCase,
    {} as unknown as LogoutUseCase,
    {} as unknown as UserRepositoryPort,
    {} as unknown as GoogleOAuthService,
  );
}

async function withFrontendEnv(
  env: { FRONTEND_URL?: string | undefined; CORS_ORIGINS?: string | undefined },
  fn: () => Promise<void>,
): Promise<void> {
  const originalFrontendUrl = process.env['FRONTEND_URL'];
  const originalCorsOrigins = process.env['CORS_ORIGINS'];

  try {
    if (env.FRONTEND_URL === undefined) {
      delete process.env['FRONTEND_URL'];
    } else {
      process.env['FRONTEND_URL'] = env.FRONTEND_URL;
    }

    if (env.CORS_ORIGINS === undefined) {
      delete process.env['CORS_ORIGINS'];
    } else {
      process.env['CORS_ORIGINS'] = env.CORS_ORIGINS;
    }

    await fn();
  } finally {
    if (originalFrontendUrl === undefined) {
      delete process.env['FRONTEND_URL'];
    } else {
      process.env['FRONTEND_URL'] = originalFrontendUrl;
    }

    if (originalCorsOrigins === undefined) {
      delete process.env['CORS_ORIGINS'];
    } else {
      process.env['CORS_ORIGINS'] = originalCorsOrigins;
    }
  }
}

async function invokeInvalidStateCallback(controller: AuthController): Promise<{
  status: ReturnType<typeof vi.fn>;
  redirect: ReturnType<typeof vi.fn>;
  clearCookie: ReturnType<typeof vi.fn>;
}> {
  const redirect = vi.fn();
  const status = vi.fn().mockReturnValue({ redirect });
  const clearCookie = vi.fn();
  const request = { cookies: {} } as unknown as FastifyRequest;
  const reply = { status, clearCookie } as unknown as FastifyReply;

  await controller.googleCallback(undefined, undefined, undefined, request, reply);
  expect(clearCookie).not.toHaveBeenCalled();
  return { status, redirect, clearCookie };
}

describe('AuthController.getFrontendUrl (unit)', () => {
  it('uses first non-blank CORS_ORIGINS entry and strips trailing slash when FRONTEND_URL is unset', async () => {
    const controller = createController();
    await withFrontendEnv(
      {
        FRONTEND_URL: undefined,
        CORS_ORIGINS: ', , https://app.example.com/, https://other.example.com',
      },
      async () => {
        const { status, redirect } = await invokeInvalidStateCallback(controller);
        expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
        expect(redirect).toHaveBeenCalledWith(
          'https://app.example.com/login?oauth_error=invalid_state',
        );
      },
    );
  });

  it("falls back to http://localhost:5173 when FRONTEND_URL is '/'", async () => {
    const controller = createController();
    await withFrontendEnv({ FRONTEND_URL: '/', CORS_ORIGINS: undefined }, async () => {
      const { status, redirect } = await invokeInvalidStateCallback(controller);
      expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
      expect(redirect).toHaveBeenCalledWith(
        'http://localhost:5173/login?oauth_error=invalid_state',
      );
    });
  });

  it("falls back to http://localhost:5173 when FRONTEND_URL is '///'", async () => {
    const controller = createController();
    await withFrontendEnv({ FRONTEND_URL: '///', CORS_ORIGINS: undefined }, async () => {
      const { status, redirect } = await invokeInvalidStateCallback(controller);
      expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
      expect(redirect).toHaveBeenCalledWith(
        'http://localhost:5173/login?oauth_error=invalid_state',
      );
    });
  });

  it('strips trailing slashes from FRONTEND_URL', async () => {
    const controller = createController();
    await withFrontendEnv(
      { FRONTEND_URL: 'https://arb.example.com///', CORS_ORIGINS: undefined },
      async () => {
        const { status, redirect } = await invokeInvalidStateCallback(controller);
        expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
        expect(redirect).toHaveBeenCalledWith(
          'https://arb.example.com/login?oauth_error=invalid_state',
        );
      },
    );
  });

  it('falls back to http://localhost:5173 when neither FRONTEND_URL nor CORS_ORIGINS is set', async () => {
    const controller = createController();
    await withFrontendEnv({ FRONTEND_URL: undefined, CORS_ORIGINS: undefined }, async () => {
      const { status, redirect } = await invokeInvalidStateCallback(controller);
      expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
      expect(redirect).toHaveBeenCalledWith(
        'http://localhost:5173/login?oauth_error=invalid_state',
      );
    });
  });

  it('falls back to http://localhost:5173 when CORS_ORIGINS contains only commas and spaces', async () => {
    const controller = createController();
    await withFrontendEnv({ FRONTEND_URL: undefined, CORS_ORIGINS: ' , , ' }, async () => {
      const { status, redirect } = await invokeInvalidStateCallback(controller);
      expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
      expect(redirect).toHaveBeenCalledWith(
        'http://localhost:5173/login?oauth_error=invalid_state',
      );
    });
  });

  it('prefers FRONTEND_URL over CORS_ORIGINS when both are set', async () => {
    const controller = createController();
    await withFrontendEnv(
      {
        FRONTEND_URL: 'https://primary.example.com',
        CORS_ORIGINS: 'https://cors.example.com',
      },
      async () => {
        const { status, redirect } = await invokeInvalidStateCallback(controller);
        expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
        expect(redirect).toHaveBeenCalledWith(
          'https://primary.example.com/login?oauth_error=invalid_state',
        );
      },
    );
  });

  it('falls back to CORS_ORIGINS when FRONTEND_URL is whitespace-only', async () => {
    const controller = createController();
    await withFrontendEnv(
      { FRONTEND_URL: '   ', CORS_ORIGINS: 'https://cors.example.com/' },
      async () => {
        const { status, redirect } = await invokeInvalidStateCallback(controller);
        expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
        expect(redirect).toHaveBeenCalledWith(
          'https://cors.example.com/login?oauth_error=invalid_state',
        );
      },
    );
  });

  it('falls back to http://localhost:5173 when FRONTEND_URL is whitespace-only and CORS_ORIGINS is unset', async () => {
    const controller = createController();
    await withFrontendEnv({ FRONTEND_URL: '   ', CORS_ORIGINS: undefined }, async () => {
      const { status, redirect } = await invokeInvalidStateCallback(controller);
      expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
      expect(redirect).toHaveBeenCalledWith(
        'http://localhost:5173/login?oauth_error=invalid_state',
      );
    });
  });

  it('trims padded FRONTEND_URL and strips trailing slash', async () => {
    const controller = createController();
    await withFrontendEnv(
      { FRONTEND_URL: '  https://arb.example.com/  ', CORS_ORIGINS: undefined },
      async () => {
        const { status, redirect } = await invokeInvalidStateCallback(controller);
        expect(status).toHaveBeenCalledWith(HttpStatus.FOUND);
        expect(redirect).toHaveBeenCalledWith(
          'https://arb.example.com/login?oauth_error=invalid_state',
        );
      },
    );
  });
});
