# Spec: Identity (Auth, Google OAuth2 & User Preferences) — V1

Module ID: `identity`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Fornecer autenticação segura, sessão persistente e gerenciamento de preferências por usuário dentro do serviço `apps/api`, preparando a base multi-tenant para o futuro modelo SaaS. Este módulo entrega:

1. **Cadastro e login por email/senha** com hash Argon2id.
2. **Login social com Google OAuth2** (criando ou vinculando conta existente pelo email verificado).
3. **Sessão JWT com rotação de Refresh Token** (`accessToken` curto de 15m + `refreshToken` opaco de 7d em cookie `HttpOnly; Secure; SameSite=Lax`, com detecção de reuso).
4. **Preferências do usuário persistidas no PostgreSQL**: tema (`light` | `dark`), idioma (`pt-BR` | `en`), rotas desabilitadas na matriz 10×10 (`disabledRoutes`) e pares favoritos (`favoritePairs`).

**Por quê:** Garante que cada amigo do grupo (e futuros clientes SaaS) tenha suas rotas, favoritos, idioma e tema salvos entre dispositivos, além de proteger todos os streams SSE e endpoints de mercado.

## Tech Stack

- **Framework:** NestJS 11 + `@nestjs/platform-fastify`
- **JWT & Auth:** `@nestjs/jwt`, `@nestjs/passport`, `passport-google-oauth20` (ou OAuth2 PKCE/callback via Fastify), `@node-rs/argon2`
- **ORM / Banco:** Prisma 6.x (`User`, `RefreshToken`, `UserPreference`) + PostgreSQL 16
- **Validação:** Zod (`nestjs-zod` / pipes customizados)
- **Rate Limiting:** `@nestjs/throttler`
- **Testes:** Vitest 2.x

## Commands

```bash
# Gerar Prisma Client após atualizar schema
pnpm --filter @arb/database prisma:generate

# Criar/aplicar migration de identity
pnpm --filter @arb/database prisma:migrate:dev --name add_identity_models

# Testes unitários e de integração do módulo identity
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
- **`RefreshToken`**: `id` (UUID), `userId` (FK), `tokenHash` (SHA-256), `familyId` (UUID para detecção de reuso), `expiresAt`, `revokedAt?`, `createdAt`.
- **`UserPreference`**: `id` (UUID), `userId` (unique FK), `theme` (`dark` | `light`, default `dark`), `locale` (`pt-BR` | `en`, default `pt-BR`), `disabledRoutes` (`String[]`, formato `"buy:sell"`), `favoritePairs` (`String[]`, formato `"BTC-USDT"`), `updatedAt`.

## HTTP Endpoints (`/v1`)

| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| `POST` | `/v1/auth/register` | Público (rate-limited) | Cria conta com email/senha e retorna `accessToken` + cookie `refreshToken` |
| `POST` | `/v1/auth/login` | Público (rate-limited) | Autentica email/senha |
| `GET` | `/v1/auth/google` | Público | Inicia fluxo OAuth2 com Google |
| `GET` | `/v1/auth/google/callback` | Público | Valida callback Google, cria/vincula usuário, seta cookie `refreshToken` e redireciona para o frontend |
| `POST` | `/v1/auth/refresh` | Público (cookie) | Rotaciona `refreshToken` e emite novo `accessToken`; revoga família inteira se detectar reuso |
| `POST` | `/v1/auth/logout` | Autenticado | Revoga `refreshToken` atual e limpa cookie |
| `GET` | `/v1/auth/me` | Autenticado | Retorna perfil básico do usuário autenticado |
| `GET` | `/v1/users/me/preferences` | Autenticado | Retorna `theme`, `locale`, `disabledRoutes`, `favoritePairs` |
| `PATCH` | `/v1/users/me/preferences` | Autenticado | Atualiza parcialmente preferências (validado via Zod) |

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

- Use cases em `application/` dependem **exclusivamente** de interfaces em `domain/ports/` (nunca de `PrismaClient` ou `@nestjs/jwt`).
- Senhas nunca aparecem em logs ou DTOs de resposta.

## Testing Strategy

- **Unitários (Vitest):** todos os use cases (`register`, `login`, `google`, `refresh` com rotação e detecção de reuso, `updatePreferences`) com repositórios in-memory.
- **Integração:** controllers + Prisma + Postgres real (`docker-compose.dev.yml`) testando fluxo completo de cookie `HttpOnly`, refresh rotation e persistência de preferências.
- **Cobertura mínima:** ≥ 85% em `apps/api/src/modules/identity/`.

## Boundaries

- **Always:**
  - Usar `argon2` para hash de senha e SHA-256 para armazenar `refreshToken` no banco.
  - Configurar CORS com `credentials: true` e lista explícita de origens (`CORS_ORIGINS`).
  - Aplicar throttling estrito em `/v1/auth/login` e `/v1/auth/register` (ex.: 10 req/min por IP).
- **Ask first:**
  - Alterar tempo de expiração de tokens ou política de cookies em produção.
  - Adicionar novos provedores OAuth além do Google.
- **Never:**
  - Retornar `passwordHash` ou `refreshToken` em JSON de resposta (apenas cookie `HttpOnly` para refresh).
  - Aceitar token JWT sem validar assinatura e expiração.

## Success Criteria

- [ ] Usuário consegue registrar e logar via email/senha recebendo `accessToken` JWT (15m) + cookie `refreshToken` `HttpOnly`.
- [ ] Fluxo Google OAuth2 cria ou vincula usuário existente e redireciona autenticado ao frontend.
- [ ] Reuso de um `refreshToken` já rotacionado revoga toda a família de tokens e retorna `401`.
- [ ] `GET/PATCH /v1/users/me/preferences` persiste e retorna `theme`, `locale`, `disabledRoutes` e `favoritePairs` no PostgreSQL.
- [ ] Cobertura de testes ≥ 85% no módulo `identity`.

## Out of Scope (Deferred)

- Planos pagos, assinaturas e cobrança (SaaS billing — V2).
- Recuperação de senha por e-mail SMTP (V2).
- Autenticação de dois fatores (2FA/TOTP — V2).

## Open Questions

- Nenhuma pendência bloqueante para iniciar a implementação.
