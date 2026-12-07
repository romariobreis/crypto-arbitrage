import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { loadApiEnv } from '../../../config/env.js';
import { LoginWithGoogleUseCase } from '../application/use-cases/login-with-google.use-case.js';
import { LoginWithPasswordUseCase } from '../application/use-cases/login-with-password.use-case.js';
import { LogoutUseCase } from '../application/use-cases/logout.use-case.js';
import { RefreshSessionUseCase } from '../application/use-cases/refresh-session.use-case.js';
import { RegisterUserUseCase } from '../application/use-cases/register-user.use-case.js';
import { UpdatePreferencesUseCase } from '../application/use-cases/update-preferences.use-case.js';
import {
  PASSWORD_HASHER_PORT,
  type PasswordHasherPort,
} from '../domain/ports/password-hasher.port.js';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  type RefreshTokenRepositoryPort,
} from '../domain/ports/refresh-token-repository.port.js';
import { TOKEN_SERVICE_PORT, type TokenServicePort } from '../domain/ports/token-service.port.js';
import {
  USER_REPOSITORY_PORT,
  type UserRepositoryPort,
} from '../domain/ports/user-repository.port.js';
import { Argon2PasswordHasherAdapter } from './adapters/argon2-password-hasher.adapter.js';
import { JwtTokenAdapter } from './adapters/jwt-token.adapter.js';
import { PrismaRefreshTokenRepository } from './adapters/prisma-refresh-token.repository.js';
import { PrismaUserRepository } from './adapters/prisma-user.repository.js';
import { AuthController } from './http/auth.controller.js';
import { GoogleOAuthService } from './http/google-oauth.service.js';
import { JwtAuthGuard } from './http/jwt-auth.guard.js';
import { PreferencesController } from './http/preferences.controller.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const env = loadApiEnv();
        return {
          secret: env.JWT_SECRET,
          signOptions: { expiresIn: '15m', algorithm: 'HS256' },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController, PreferencesController],
  providers: [
    {
      provide: USER_REPOSITORY_PORT,
      useClass: PrismaUserRepository,
    },
    {
      provide: REFRESH_TOKEN_REPOSITORY_PORT,
      useClass: PrismaRefreshTokenRepository,
    },
    {
      provide: PASSWORD_HASHER_PORT,
      useClass: Argon2PasswordHasherAdapter,
    },
    {
      provide: TOKEN_SERVICE_PORT,
      useClass: JwtTokenAdapter,
    },
    {
      provide: RegisterUserUseCase,
      useFactory: (
        userRepo: UserRepositoryPort,
        refreshRepo: RefreshTokenRepositoryPort,
        hasher: PasswordHasherPort,
        tokenService: TokenServicePort,
      ) => new RegisterUserUseCase(userRepo, refreshRepo, hasher, tokenService),
      inject: [
        USER_REPOSITORY_PORT,
        REFRESH_TOKEN_REPOSITORY_PORT,
        PASSWORD_HASHER_PORT,
        TOKEN_SERVICE_PORT,
      ],
    },
    {
      provide: LoginWithPasswordUseCase,
      useFactory: (
        userRepo: UserRepositoryPort,
        refreshRepo: RefreshTokenRepositoryPort,
        hasher: PasswordHasherPort,
        tokenService: TokenServicePort,
      ) => new LoginWithPasswordUseCase(userRepo, refreshRepo, hasher, tokenService),
      inject: [
        USER_REPOSITORY_PORT,
        REFRESH_TOKEN_REPOSITORY_PORT,
        PASSWORD_HASHER_PORT,
        TOKEN_SERVICE_PORT,
      ],
    },
    {
      provide: LoginWithGoogleUseCase,
      useFactory: (
        userRepo: UserRepositoryPort,
        refreshRepo: RefreshTokenRepositoryPort,
        tokenService: TokenServicePort,
      ) => new LoginWithGoogleUseCase(userRepo, refreshRepo, tokenService),
      inject: [USER_REPOSITORY_PORT, REFRESH_TOKEN_REPOSITORY_PORT, TOKEN_SERVICE_PORT],
    },
    {
      provide: RefreshSessionUseCase,
      useFactory: (
        userRepo: UserRepositoryPort,
        refreshRepo: RefreshTokenRepositoryPort,
        tokenService: TokenServicePort,
      ) => new RefreshSessionUseCase(userRepo, refreshRepo, tokenService),
      inject: [USER_REPOSITORY_PORT, REFRESH_TOKEN_REPOSITORY_PORT, TOKEN_SERVICE_PORT],
    },
    {
      provide: LogoutUseCase,
      useFactory: (refreshRepo: RefreshTokenRepositoryPort, tokenService: TokenServicePort) =>
        new LogoutUseCase(refreshRepo, tokenService),
      inject: [REFRESH_TOKEN_REPOSITORY_PORT, TOKEN_SERVICE_PORT],
    },
    {
      provide: UpdatePreferencesUseCase,
      useFactory: (userRepo: UserRepositoryPort) => new UpdatePreferencesUseCase(userRepo),
      inject: [USER_REPOSITORY_PORT],
    },
    {
      provide: GoogleOAuthService,
      useFactory: () => new GoogleOAuthService(),
    },
    JwtAuthGuard,
  ],
  exports: [JwtAuthGuard, TOKEN_SERVICE_PORT],
})
export class IdentityModule {}
