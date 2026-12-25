# Spec Delta: Production Audit Fixes, Atomic Google-Link Token Revocation & PR #12 Test Hardening

Status: proposed
Related specs: [SPEC-identity.md](./SPEC-identity.md), [SPEC-exchange-metadata.md](./SPEC-exchange-metadata.md)
Audit window: `2026-12-22T00:00:00Z` to `2026-12-25T12:03:00Z` (read-only VPS inspection on `arb.ihells.com.br`)

## Objective

Close one identity security gap, fix verified production bugs uncovered in the `metadata` worker since `2026-12-22`, and eliminate every remaining test coverage gap (`M1`, `m1`–`m6`) from Round 3 of PR #12.

## Production Audit Summary (Read-Only, `2026-12-22` → `2026-12-25`)

- **Container health:** All 7 containers running 3–4 days with `RestartCount=0`, `OOMKilled=false`, `ExitCode=0`, and healthy checks (`api`, `postgres`, `redis`, `web`).
- **API / Engine / Postgres / Redis / Caddy:** `api` and `arbitrage-engine` emitted 0 log lines since `2026-12-21T14:24Z` (no log files created for `2026-12-22..25`). `postgres` emitted only routine checkpoints (`1004` pairs). `web` (Caddy) emitted `30,075` local healthcheck entries, normal ACME logs, and `5` SSE client-cancel warnings (`reading: context canceled` on `/v1/arbitrage/stream`). No 5xx or exceptions observed in logs (Caddy external access logging is not enabled).
- **Verified code bugs in `apps/metadata`:**
  1. **Poisoned CCXT `loadMarkets()` cache (`okx`, `gateio`, `coinbase`, `kucoin`):** `1,009` failures each since `2026-12-22` (`433/433` cycles since `2026-12-24`). CCXT's `Exchange.loadMarkets(false)` caches rejected `this.marketsLoading` forever when a cached client fails once (e.g., `gateio` repeating the exact Day-1 `EAI_AGAIN api.gateio.ws` failure on `loadMarkets`, `fetchDepositWithdrawFees`, and `fetchTradingFees`).
  2. **Unsupported/broken plural `fetchTradingFees()` (`bybit` `918×`, `bitget` `817×`):** CCXT `bybit.fetchTradingFees()` unconditionally throws `NotSupported` for spot markets. `bitget.fetchTradingFees()` throws `bitget does not have market symbol STRATOUSDT` (400× since `2026-12-24`), skipping singular `fetchTradingFee` fallback.
  3. **MEXC timestamp skew (`80×` since `2026-12-22`, `53×` since `2026-12-24`):** `code: 700003` (`Timestamp for this request is outside of the recvWindow`). CCXT defaults to `adjustForTimeDifference: false` and `recvWindow: 5000`.
  4. **AwesomeAPI FX HTTP 429 hammering (`453×` since `2026-12-22`, `262×` since `2026-12-24`):** Binance `USDTBRL` 5s timeouts (`579×`) fall back to AwesomeAPI every 60s without honoring HTTP `429` cooldown / `Retry-After`.
- **Non-code infrastructure observations (out of scope, no VPS edits):**
  - `ingestion` logged `2,082` `EAI_AGAIN` DNS errors across all 10 exchanges and `4,655` debug volume-refresh failures (`UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_BODY_TIMEOUT`). Host `/etc/resolv.conf` points to `systemd-resolved` stub `127.0.0.53`, forwarded via Docker `127.0.0.11`.
  - `binance` (`1,004`) and `kucoin` (`927`) had frequent `ws unexpected close` (code `1006`) without crashing or restarting.
  - `infra-metadata-1` runs with `384MiB` memory limit (VPS `.env` override vs `768m` compose default), currently at `67.22%` (`258.1MiB`).

## Current Behavior

1. **Identity (`SPEC-identity.md`):**
   - `PrismaUserRepository.linkGoogleAccount()` updates `googleId` and sets `passwordHash: null`, leaving pre-existing refresh token families active.
   - `LoginWithGoogleUseCase.execute()` calls `linkGoogleAccount()` even if `existingByEmail.googleId === input.googleId` (rare race between `findByGoogleId` and `findByEmail`).
2. **Metadata (`SPEC-exchange-metadata.md`):**
   - `CcxtMetadataAdapter` keeps a failed client in `clientCache` indefinitely after `loadMarkets()` throws.
   - `CcxtMetadataAdapter` retries plural `fetchTradingFees()` forever on `NotSupported` (`bybit`) and does not fall back to singular `fetchTradingFee()` when plural `fetchTradingFees()` fails (`bybit`, `bitget`).
   - `buildCcxtClientConfig()` does not set `adjustForTimeDifference: true` or `recvWindow: 10000`.
   - `AwesomeApiFxAdapter` calls AwesomeAPI on every Binance failure even immediately after receiving HTTP `429`.
3. **Test gaps from PR #12 Round 3:**
   - `M1`: No tests for `AuthController.getFrontendUrl()` edge cases (`CORS_ORIGINS` leading comma/blank, `FRONTEND_URL='/'` and `'///'`, trailing slash stripping, unset fallback).
   - `m1`: `google-oauth.service.spec.ts` loops `i < 4` (depth 4) instead of inclusive `depth === 5` (`i < 5`).
   - `m2`: Missing explicit `UND_ERR_CONNECT_TIMEOUT` no-retry row in `it.each` in `google-oauth.service.spec.ts`.
   - `m3`: Missing secondary `readJsonSafely` branches (`GET /userinfo` invalid JSON with 2 calls/no retry; missing `content-type` -> `unknown`; non-`Error` throw -> `UnknownError`; unquoted token fixture verifying `SyntaxError.message` is never leaked).
   - `m4`: Missing `?error=` (empty) with valid `state` and `code` missing/empty/`2049` chars in `identity.integration.spec.ts`.
   - `m5`: Post-`state` error redirects in `identity.integration.spec.ts` do not assert full `clearCookie` attributes (`Path=/v1/auth/google`, `HttpOnly`, `SameSite=Lax`, empty value) and absence of `refreshToken` on every redirect case.
   - `m6`: `apps/web/src/features/auth/auth.spec.tsx` successful submit test does not mock `/v1/users/me/preferences` with `200` (triggering unintended `clearLocalSession()`) and does not assert `/v1/auth/login` was called.

## New Behavior

1. **Atomic refresh token revocation on Google link:**
   - `PrismaUserRepository.linkGoogleAccount(userId, googleId, avatarUrl)` runs inside `this.prisma.$transaction(async (tx) => { ... })`:
     - Updates `user` setting `googleId`, `passwordHash: null`, and `avatarUrl` (when truthy).
     - Calls `tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })` atomically in the same transaction.
   - `LoginWithGoogleUseCase.execute()` skips `linkGoogleAccount()` (reusing `existingByEmail`) if `existingByEmail.googleId === input.googleId` to avoid revoking an already-linked user's sessions on a lookup race. When `!existingByEmail.googleId`, it calls `linkGoogleAccount()` before issuing the new Google session via `issueAuthSession()`.
   - `InMemoryUserRepository` accepts an optional `InMemoryRefreshTokenRepository` to emulate atomic user-level revocation in unit tests.
2. **Metadata worker fixes:**
   - `CcxtMetadataAdapter`:
     - On `loadMarkets()` rejection, deletes `exchange` from `this.clientCache` so the next cycle instantiates a fresh client without poisoned `marketsLoading`, while still proceeding to `client.fetchCurrencies()` on the current cycle.
     - Tracks `unsupportedPluralFees = new Set<ExchangeId>()`. On `fetchTradingFees()` rejection with `error.name === 'NotSupported'`, adds `exchange` to `unsupportedPluralFees`.
     - When plural `fetchTradingFees()` fails (any error, including `bybit` `NotSupported` and `bitget` `STRATOUSDT`) and `client.has?.fetchTradingFee && typeof client.fetchTradingFee === 'function'`, falls back to `this.fetchSingleTradingFee(client)` in the same cycle before falling back to `client.fees?.trading?.taker` / `DEFAULT_TAKER_RATE`.
     - `buildCcxtClientConfig()` adds `adjustForTimeDifference: true` and `recvWindow: 10000` inside `options`.
   - `AwesomeApiFxAdapter`:
     - Tracks `awesomeApiCooldownUntilMs = 0`.
     - On HTTP `429`, parses `Retry-After` header (delta seconds or HTTP date), clamps cooldown to `[60_000ms, 15 * 60_000ms]` (default `5 * 60_000ms`), and records `awesomeApiCooldownUntilMs = clock.nowMs() + cooldownMs`.
     - While `clock.nowMs() < awesomeApiCooldownUntilMs`, skips outbound HTTP calls to AwesomeAPI and throws a descriptive cooldown error.
3. **PR #12 Round 3 test gaps (`M1`, `m1`–`m6`):**
   - Implement every test assertion listed in Current Behavior (`M1` in a unit test file `apps/api/src/modules/identity/tests/auth.controller.spec.ts` restoring env vars in `finally` so it runs cleanly even without Docker/Postgres; `m1`–`m3` in `google-oauth.service.spec.ts`; `m4`–`m5` in `identity.integration.spec.ts`; `m6` in `apps/web/src/features/auth/auth.spec.tsx`).

## Tech Stack

- NestJS 11 + Fastify, Prisma 6 + PostgreSQL 16, Vitest 2, React 19 + Testing Library, CCXT 4.x, `undici`.

## Commands

```bash
# Targeted unit tests
pnpm --filter @arb/api test -- src/modules/identity/tests/identity.use-cases.spec.ts src/modules/identity/tests/google-oauth.service.spec.ts src/modules/identity/tests/auth.controller.spec.ts
pnpm --filter @arb/metadata test
pnpm --filter @arb/web test -- src/features/auth/auth.spec.tsx

# Integration tests (requires Postgres 16 + Redis 7 running)
pnpm --filter @arb/api test -- src/modules/identity/tests/identity.integration.spec.ts

# Quality gates across changed packages
pnpm --filter @arb/api --filter @arb/metadata --filter @arb/web typecheck
pnpm --filter @arb/api --filter @arb/metadata --filter @arb/web lint
pnpm --filter @arb/api --filter @arb/metadata --filter @arb/web build
pnpm exec prettier --check <changed-files>
```

## Project Structure

- `apps/api/src/modules/identity/` — use cases, Prisma repositories, `AuthController`, `GoogleOAuthService`, unit & integration tests
- `apps/metadata/src/` — `CcxtMetadataAdapter`, `AwesomeApiFxAdapter`, unit tests
- `apps/web/src/features/auth/` — `auth.spec.tsx`
- `spec/en/SPEC-prod-audit-oauth-hardening.md` — this delta spec
- `tasks/plan.md`, `tasks/todo.md` — implementation plan and task checklist

## Code Style

```ts
async linkGoogleAccount(
  userId: string,
  googleId: string,
  avatarUrl?: string | null,
): Promise<UserEntity> {
  const row = await this.prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        googleId,
        passwordHash: null,
        ...(avatarUrl ? { avatarUrl } : {}),
      },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return updated;
  });
  return toDomainUser(row);
}
```

## Testing Strategy

- Unit tests with mocked/in-memory ports for `LoginWithGoogleUseCase`, `PrismaUserRepository` transaction atomicity (plus integration test against real Postgres when available), `AuthController.getFrontendUrl()` (`M1`), `GoogleOAuthService` (`m1`–`m3`), `CcxtMetadataAdapter`, `AwesomeApiFxAdapter`, and `apps/web` `auth.spec.tsx` (`m6`).
- Integration tests in `identity.integration.spec.ts` covering atomic revocation of multiple pre-link refresh token families on Google account linking, `m4`, and `m5`. Note: if local Docker Desktop / Postgres 5433 is offline, unit tests still execute and integration tests must be explicitly flagged as skipped/blocked by local Docker daemon (never silently deleted or mocked away).

## Boundaries

- **Always:**
  - Keep `linkGoogleAccount()` user update and refresh token revocation inside the same Prisma transaction.
  - Restore mutated `process.env` entries in `finally` blocks.
  - Keep error logging sanitized (no tokens, secrets, URLs, or raw JSON snippets).
  - Run typecheck, lint, prettier check, build, and tests for all modified packages.
- **Ask first:**
  - Any write or config change on the production VPS (including DNS resolver or memory limit changes).
  - Any Prisma schema change or new dependency.
- **Never:**
  - Execute write/destructive commands on the VPS.
  - Commit or print `.env` or secrets.
  - Stage or commit untracked `.github/agents/`, `.github/hooks/`, `.github/skills/`.
  - Edit `tasks/en/*` or `tasks/pt-BR/*` or weaken existing test assertions.

## Success Criteria

- [ ] `PrismaUserRepository.linkGoogleAccount()` clears `passwordHash: null` and revokes all active (`revokedAt: null`) refresh token rows for `userId` in one Prisma transaction.
- [ ] `LoginWithGoogleUseCase` avoids calling `linkGoogleAccount()` when `existingByEmail.googleId === input.googleId`, and revokes pre-link sessions when linking an email/password account before issuing the new Google session.
- [ ] `CcxtMetadataAdapter` evicts failed clients on `loadMarkets()` rejection, skips permanently unsupported plural `fetchTradingFees()` after `NotSupported`, falls back to singular `fetchTradingFee()`, and sets `adjustForTimeDifference: true` + `recvWindow: 10000`.
- [ ] `AwesomeApiFxAdapter` enforces bounded cooldown on HTTP `429` honoring `Retry-After`.
- [ ] `M1` and `m1`–`m6` test cases are all added and passing.
- [ ] Typecheck, lint, prettier check, build, and unit tests pass for `@arb/api`, `@arb/metadata`, and `@arb/web`.
- [ ] PR opened against `main` via `gh pr create --base main` with only scoped files committed.

## Out of Scope (Deferred)

- Hostinger VPS DNS resolver tuning (`systemd-resolved` / Docker `dns:` config) — requires explicit user approval and infra change.
- Caddy external HTTP access log enablement — infra config change deferred.
- Adjusting `infra-metadata-1` `mem_limit` override on VPS `.env` — currently healthy at 67% with 0 OOMs.
- Investigating `binance` / `kucoin` WS code `1006` disconnects beyond VPS DNS fix — deferred until DNS instability is resolved.

## Open Questions

- Local Docker Desktop is currently stopped (ports `5433` and `6379` unreachable), so live Postgres integration tests in `identity.integration.spec.ts` will be verified by GitHub Actions CI on the PR unless the user starts Docker locally.
