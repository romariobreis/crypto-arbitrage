import { randomBytes, timingSafeEqual } from 'node:crypto';
import '@fastify/cookie';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { sanitizeErrorMessage } from '@arb/config';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { LoginWithGoogleUseCase } from '../../application/use-cases/login-with-google.use-case.js';
import { LoginWithPasswordUseCase } from '../../application/use-cases/login-with-password.use-case.js';
import { LogoutUseCase } from '../../application/use-cases/logout.use-case.js';
import { RefreshSessionUseCase } from '../../application/use-cases/refresh-session.use-case.js';
import { RegisterUserUseCase } from '../../application/use-cases/register-user.use-case.js';
import { toPublicUser, type PublicUser } from '../../domain/entities/user.entity.js';
import {
  EmailAlreadyExistsError,
  InvalidCredentialsError,
  InvalidRefreshTokenError,
  OAuthAccountConflictError,
  RefreshTokenReuseDetectedError,
} from '../../domain/errors/identity.errors.js';
import {
  USER_REPOSITORY_PORT,
  type UserRepositoryPort,
} from '../../domain/ports/user-repository.port.js';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { LoginDto, LoginSchema, RegisterDto, RegisterSchema } from './dto/auth.dto.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { type AuthenticatedUser, CurrentUser, JwtAuthGuard } from './jwt-auth.guard.js';

const REFRESH_COOKIE_NAME = 'refreshToken';
const OAUTH_STATE_COOKIE_NAME = 'oauth_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 600;
const MAX_OAUTH_STATE_LENGTH = 256;
const MAX_OAUTH_CODE_LENGTH = 2048;
const REFRESH_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const AUTH_RATE_LIMIT = process.env['NODE_ENV'] === 'test' ? 200 : 10;
const AUTH_REFRESH_LIMIT = process.env['NODE_ENV'] === 'test' ? 200 : 20;

export interface AuthResponseBody {
  user: PublicUser;
  accessToken: string;
}

@Controller('v1/auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    @Inject(RegisterUserUseCase)
    private readonly registerUser: RegisterUserUseCase,
    @Inject(LoginWithPasswordUseCase)
    private readonly loginWithPassword: LoginWithPasswordUseCase,
    @Inject(LoginWithGoogleUseCase)
    private readonly loginWithGoogle: LoginWithGoogleUseCase,
    @Inject(RefreshSessionUseCase)
    private readonly refreshSession: RefreshSessionUseCase,
    @Inject(LogoutUseCase)
    private readonly logoutUseCase: LogoutUseCase,
    @Inject(USER_REPOSITORY_PORT)
    private readonly userRepo: UserRepositoryPort,
    @Inject(GoogleOAuthService)
    private readonly googleOAuth: GoogleOAuthService,
  ) {}

  @Post('register')
  @Throttle({ default: { limit: AUTH_RATE_LIMIT, ttl: 60_000 } })
  @UsePipes(new ZodValidationPipe(RegisterSchema))
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseBody> {
    try {
      const session = await this.registerUser.execute(dto);
      this.setRefreshCookie(reply, session.refreshToken);
      return {
        user: session.user,
        accessToken: session.accessToken,
      };
    } catch (error) {
      if (error instanceof EmailAlreadyExistsError) {
        throw new ConflictException(error.message);
      }
      throw error;
    }
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: AUTH_RATE_LIMIT, ttl: 60_000 } })
  @UsePipes(new ZodValidationPipe(LoginSchema))
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseBody> {
    try {
      const session = await this.loginWithPassword.execute(dto);
      this.setRefreshCookie(reply, session.refreshToken);
      return {
        user: session.user,
        accessToken: session.accessToken,
      };
    } catch (error) {
      if (error instanceof InvalidCredentialsError) {
        throw new UnauthorizedException(error.message);
      }
      throw error;
    }
  }

  @Get('google')
  googleLogin(@Res() reply: FastifyReply): void {
    const state = randomBytes(24).toString('base64url');
    const url = this.googleOAuth.buildAuthorizationUrl(state);
    reply.setCookie(OAUTH_STATE_COOKIE_NAME, state, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      path: '/v1/auth/google',
      maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
    });
    reply.status(HttpStatus.FOUND).redirect(url);
  }

  @Get('google/callback')
  @Throttle({ default: { limit: AUTH_REFRESH_LIMIT, ttl: 60_000 } })
  async googleCallback(
    @Query('code') code: unknown,
    @Query('state') state: unknown,
    @Query('error') oauthError: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const cookieState = request.cookies[OAUTH_STATE_COOKIE_NAME];
    if (
      typeof state !== 'string' ||
      state.length === 0 ||
      state.length > MAX_OAUTH_STATE_LENGTH ||
      typeof cookieState !== 'string' ||
      !this.isValidState(state, cookieState)
    ) {
      this.redirectWithOAuthError(reply, 'invalid_state');
      return;
    }

    reply.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      path: '/v1/auth/google',
    });

    if (oauthError !== undefined && oauthError !== '') {
      this.redirectWithOAuthError(
        reply,
        oauthError === 'access_denied' ? 'access_denied' : 'auth_failed',
      );
      return;
    }

    if (typeof code !== 'string' || code.length === 0 || code.length > MAX_OAUTH_CODE_LENGTH) {
      this.redirectWithOAuthError(reply, 'auth_failed');
      return;
    }

    try {
      const profile = await this.googleOAuth.exchangeCodeForProfile(code);
      const session = await this.loginWithGoogle.execute(profile);
      this.setRefreshCookie(reply, session.refreshToken);
      reply.status(HttpStatus.FOUND).redirect(`${this.getFrontendUrl()}/auth/callback`);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        this.logger.warn(
          `Google OAuth unavailable: ${sanitizeErrorMessage(error, { secrets: [code] })}`,
        );
        this.redirectWithOAuthError(reply, 'provider_unavailable');
        return;
      }
      if (error instanceof OAuthAccountConflictError) {
        this.redirectWithOAuthError(reply, 'account_conflict');
        return;
      }
      if (error instanceof InvalidCredentialsError || error instanceof UnauthorizedException) {
        this.logger.warn(
          `Google OAuth rejected: ${sanitizeErrorMessage(error, { secrets: [code] })}`,
        );
        this.redirectWithOAuthError(reply, 'auth_failed');
        return;
      }
      this.logger.error(
        `Google OAuth callback error: ${sanitizeErrorMessage(error, { secrets: [code] })}`,
      );
      this.redirectWithOAuthError(reply, 'auth_failed');
    }
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: AUTH_REFRESH_LIMIT, ttl: 60_000 } })
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponseBody> {
    const refreshToken = request.cookies[REFRESH_COOKIE_NAME] ?? '';
    try {
      const session = await this.refreshSession.execute({ refreshToken });
      this.setRefreshCookie(reply, session.refreshToken);
      return {
        user: session.user,
        accessToken: session.accessToken,
      };
    } catch (error) {
      if (
        error instanceof InvalidRefreshTokenError ||
        error instanceof RefreshTokenReuseDetectedError
      ) {
        this.clearRefreshCookie(reply);
        throw new UnauthorizedException(error.message);
      }
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: AUTH_REFRESH_LIMIT, ttl: 60_000 } })
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const refreshToken = request.cookies[REFRESH_COOKIE_NAME];
    await this.logoutUseCase.execute({ refreshToken });
    this.clearRefreshCookie(reply);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@CurrentUser() user: AuthenticatedUser): Promise<{ user: PublicUser }> {
    const entity = await this.userRepo.findById(user.id);
    if (!entity) {
      throw new UnauthorizedException('User no longer exists');
    }
    return { user: toPublicUser(entity) };
  }

  private isValidState(state: string, cookieState: string): boolean {
    const stateBuf = Buffer.from(state, 'utf8');
    const cookieBuf = Buffer.from(cookieState, 'utf8');
    if (stateBuf.length !== cookieBuf.length) {
      return false;
    }
    return timingSafeEqual(stateBuf, cookieBuf);
  }

  private getFrontendUrl(): string {
    const corsFirst = process.env['CORS_ORIGINS']
      ?.split(',')
      .map((s) => s.trim())
      .find(Boolean);
    const rawFrontendUrl =
      process.env['FRONTEND_URL']?.trim() || corsFirst || 'http://localhost:5173';
    const normalized = rawFrontendUrl.replace(/\/+$/, '');
    return normalized || 'http://localhost:5173';
  }

  private redirectWithOAuthError(
    reply: FastifyReply,
    code:
      | 'invalid_state'
      | 'access_denied'
      | 'provider_unavailable'
      | 'account_conflict'
      | 'auth_failed',
  ): void {
    reply.status(HttpStatus.FOUND).redirect(`${this.getFrontendUrl()}/login?oauth_error=${code}`);
  }

  private setRefreshCookie(reply: FastifyReply, token: string): void {
    reply.setCookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      path: '/v1/auth',
      maxAge: REFRESH_MAX_AGE_SECONDS,
    });
  }

  private clearRefreshCookie(reply: FastifyReply): void {
    reply.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      path: '/v1/auth',
    });
  }
}
