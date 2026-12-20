# Spec: Identity (Auth, Google OAuth2 & User Preferences) — V1

Module ID: `identity`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Provide secure authentication, persistent sessions, and per-user preference management inside the `apps/api` service, laying the multi-tenant foundation for the future SaaS model. This module delivers:

1. **Email/password registration and login** with Argon2id hashing.
2. **Social login with Google OAuth2** (creating or linking an existing account by verified email).
3. **JWT sessions with Refresh Token rotation** (short-lived 15m `accessToken` + opaque 7d `refreshToken` in an `HttpOnly; Secure; SameSite=Lax` cookie, with reuse detection).
4. **User preferences persisted in PostgreSQL**: theme (`light` | `dark`), locale (`pt-BR` | `en`), disabled routes on the 10×10 matrix (`disabledRoutes`), and favorite pairs (`favoritePairs`).

**Why:** Ensures each friend in the group (and future SaaS customers) has their routes, favorites, language, and theme synced across devices, while protecting all SSE streams and market endpoints.

## Tech Stack

- **Framework:** NestJS 11 + `@nestjs/platform-fastify`
- **JWT & Auth:** `@nestjs/jwt`, `@nestjs/passport`, `passport-google-oauth20` (or OAuth2 PKCE/callback via Fastify), `@node-rs/argon2`
- **ORM / Database:** Prisma 6.x (`User`, `RefreshToken`, `UserPreference`) + PostgreSQL 16
- **Validation:** Zod (`nestjs-zod` / custom pipes)
- **Rate Limiting:** `@nestjs/throttler`
- **Testing:** Vitest 2.x

## Commands

```bash
# Generate Prisma Client after updating the schema
pnpm --filter @arb/database prisma:generate

# Create/apply identity migration
pnpm --filter @arb/database prisma:migrate:dev --name add_identity_models

# Unit and integration tests for the identity module
pnpm --filter @arb/api test -- src/modules/identity
pnpm --filter @arb/api typecheck lint
```

## Project Structure

```text
apps/api/src/modules/identity/
├── domain/
│   ├── entities/
│   │   ├── user.entity.ts
│   │   └── user-preference.entity.ts
│   └── ports/
│       ├── user-repository.port.ts
│       ├── refresh-token-repository.port.ts
│       ├── password-hasher.port.ts
│       └── token-service.port.ts
├── application/
│   └── use-cases/
│       ├── register-user.use-case.ts
│       ├── login-with-password.use-case.ts
│       ├── login-with-google.use-case.ts
│       ├── refresh-session.use-case.ts
│       ├── logout.use-case.ts
│       └── update-preferences.use-case.ts
├── infra/
│   ├── adapters/
│   │   ├── prisma-user.repository.ts
│   │   ├── prisma-refresh-token.repository.ts
│   │   ├── argon2-password-hasher.adapter.ts
│   │   └── jwt-token.adapter.ts
│   ├── http/
│   │   ├── auth.controller.ts
│   │   ├── preferences.controller.ts
│   │   ├── jwt-auth.guard.ts
│   │   └── google-oauth.strategy.ts
│   └── identity.module.ts
└── tests/
    ├── register-user.use-case.spec.ts
    └── identity.integration.spec.ts
```

## Data Model (Prisma — `packages/database/prisma/schema.prisma`)

- **`User`**: `id` (UUID), `email` (unique), `name`, `avatarUrl?`, `passwordHash?`, `googleId?` (unique), `role` (`USER` | `ADMIN`), `createdAt`, `updatedAt`.
- **`RefreshToken`**: `id` (UUID), `userId` (FK), `tokenHash` (SHA-256), `familyId` (UUID for reuse detection), `expiresAt`, `revokedAt?`, `createdAt`.
- **`UserPreference`**: `id` (UUID), `userId` (unique FK), `theme` (`dark` | `light`, default `dark`), `locale` (`pt-BR` | `en`, default `pt-BR`), `disabledRoutes` (`String[]`, format `"buy:sell"`), `favoritePairs` (`String[]`, format `"BTC-USDT"`), `updatedAt`.

## HTTP Endpoints (`/v1`)

| Method | Route | Access | Description |
|---|---|---|---|
| `POST` | `/v1/auth/register` | Public (rate-limited) | Creates account with email/password and returns `accessToken` + `refreshToken` cookie |
| `POST` | `/v1/auth/login` | Public (rate-limited) | Authenticates email/password |
| `GET` | `/v1/auth/google` | Public | Starts Google OAuth2 flow |
| `GET` | `/v1/auth/google/callback` | Public | Validates Google callback, creates/links user, sets `refreshToken` cookie, and redirects to frontend |
| `POST` | `/v1/auth/refresh` | Public (cookie) | Rotates `refreshToken` and issues a new `accessToken`; revokes entire family if reuse is detected |
| `POST` | `/v1/auth/logout` | Authenticated | Revokes current `refreshToken` and clears cookie |
| `GET` | `/v1/auth/me` | Authenticated | Returns basic profile of the authenticated user |
| `GET` | `/v1/users/me/preferences` | Authenticated | Returns `theme`, `locale`, `disabledRoutes`, `favoritePairs` |
| `PATCH` | `/v1/users/me/preferences` | Authenticated | Partially updates preferences (validated via Zod) |

## Code Style

```ts
// apps/api/src/modules/identity/domain/ports/user-repository.port.ts
export interface UserRepositoryPort {
  findById(id: string): Promise<UserEntity | null>;
  findByEmail(email: string): Promise<UserEntity | null>;
  findByGoogleId(googleId: string): Promise<UserEntity | null>;
  createWithDefaultPreferences(input: CreateUserInput): Promise<UserEntity>;
}
```

- Use cases in `application/` depend **exclusively** on interfaces in `domain/ports/` (never on `PrismaClient` or `@nestjs/jwt`).
- Passwords never appear in logs or response DTOs.

## Testing Strategy

- **Unit (Vitest):** all use cases (`register`, `login`, `google`, `refresh` with rotation and reuse detection, `updatePreferences`) using in-memory repositories.
- **Integration:** controllers + Prisma + real Postgres (`docker-compose.dev.yml`) testing the full `HttpOnly` cookie flow, refresh rotation, and preference persistence.
- **Minimum coverage:** ≥ 85% in `apps/api/src/modules/identity/`.

## Boundaries

- **Always:**
  - Use `argon2` for password hashing and SHA-256 to store `refreshToken` in the database.
  - Configure CORS with `credentials: true` and an explicit list of origins (`CORS_ORIGINS`).
  - Apply strict throttling on `/v1/auth/login` and `/v1/auth/register` (e.g., 10 req/min per IP).
- **Ask first:**
  - Change token expiration times or production cookie policy.
  - Add OAuth providers other than Google.
- **Never:**
  - Return `passwordHash` or `refreshToken` in JSON responses (`HttpOnly` cookie only for refresh).
  - Accept a JWT token without validating signature and expiration.

## Success Criteria

- [ ] User can register and log in with email/password, receiving a JWT `accessToken` (15m) + `HttpOnly` `refreshToken` cookie.
- [ ] Google OAuth2 flow creates or links an existing user and redirects authenticated to the frontend.
- [ ] Reusing an already-rotated `refreshToken` revokes the entire token family and returns `401`.
- [ ] `GET/PATCH /v1/users/me/preferences` persists and returns `theme`, `locale`, `disabledRoutes`, and `favoritePairs` in PostgreSQL.
- [ ] Test coverage ≥ 85% in the `identity` module.

## Out of Scope (Deferred)

- Paid plans, subscriptions, and billing (SaaS billing — V2).
- Password recovery via SMTP email (V2).
- Two-factor authentication (2FA/TOTP — V2).

## Open Questions

- No blocking items to start implementation.
