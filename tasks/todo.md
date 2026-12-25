# Task Checklist: Production Audit Fixes, Atomic Google-Link Token Revocation & PR #12 Test Hardening

Plan: [plan.md](./plan.md)
Spec: [SPEC-prod-audit-oauth-hardening.md](../spec/en/SPEC-prod-audit-oauth-hardening.md)

---

## Task 1: Atomic refresh token revocation on Google account link (`@arb/api`)

**Description:** Update `PrismaUserRepository.linkGoogleAccount()` to clear `passwordHash: null` and revoke all active refresh tokens (`revokedAt: null`) for the user in one Prisma `$transaction`. Guard `LoginWithGoogleUseCase.execute()` so an already-linked matching `googleId` found via `findByEmail()` does not re-link and revoke sessions. Wire `InMemoryUserRepository` to optionally revoke active tokens in `InMemoryRefreshTokenRepository` and add unit tests covering both the use case and repository transaction atomicity.

**Acceptance criteria:**
- [x] `PrismaUserRepository.linkGoogleAccount()` runs `tx.user.update` and `tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })` inside `this.prisma.$transaction`.
- [x] `LoginWithGoogleUseCase` skips `linkGoogleAccount()` when `existingByEmail.googleId === input.googleId`, and revokes all pre-link refresh token families when linking an email/password account before issuing the new Google session.
- [x] Unit tests in `identity.use-cases.spec.ts` and `prisma-user.repository.spec.ts` pass.

**Verification:**
- [x] Tests pass: `pnpm --filter @arb/api test -- src/modules/identity/tests/identity.use-cases.spec.ts src/modules/identity/tests/prisma-user.repository.spec.ts`
- [x] Build succeeds: `pnpm --filter @arb/api typecheck`

**Dependencies:** None

**Files likely touched:**
- `apps/api/src/modules/identity/application/use-cases/login-with-google.use-case.ts`
- `apps/api/src/modules/identity/infra/adapters/prisma-user.repository.ts`
- `apps/api/src/modules/identity/tests/in-memory-ports.ts`
- `apps/api/src/modules/identity/tests/identity.use-cases.spec.ts`
- `apps/api/src/modules/identity/tests/prisma-user.repository.spec.ts`

**Estimated scope:** Medium (5 files)

---

## Task 2: Close API test gaps `M1` and `m1`–`m5` + Google-link integration test (`@arb/api`)

**Description:** Add `auth.controller.spec.ts` for `M1` (`AuthController.getFrontendUrl()` edge cases with env restored in `finally`), close `m1`–`m3` in `google-oauth.service.spec.ts`, and close `m4`–`m5` plus add an HTTP + Prisma integration test verifying multi-family refresh token revocation on Google account link in `identity.integration.spec.ts`.

**Acceptance criteria:**
- [x] `M1`: `CORS_ORIGINS` leading comma/blank, `FRONTEND_URL='/'`, `FRONTEND_URL='///'`, trailing slash stripping, and unset fallback all verified with env restored in `finally`.
- [x] `m1`: inclusive `depth === 5` loop (`for (let i = 0; i < 5; i++)`) in `google-oauth.service.spec.ts`.
- [x] `m2`: explicit `UND_ERR_CONNECT_TIMEOUT` no-retry row in `it.each` in `google-oauth.service.spec.ts`.
- [x] `m3`: `GET /userinfo` invalid JSON (2 calls/no retry), missing `content-type` -> `unknown`, non-`Error` throw -> `UnknownError`, and unquoted token fixture proving `SyntaxError.message` is not leaked.
- [x] `m4`: empty `?error=` with valid `state` and `code` missing/empty/`2049` chars in `identity.integration.spec.ts`.
- [x] `m5`: full `clearCookie` attributes (`Path=/v1/auth/google`, `HttpOnly`, `SameSite=Lax`, empty value) and absence of `refreshToken` verified across all post-`state` error redirects in `identity.integration.spec.ts`.
- [x] Integration test asserts linking an email/password account with 2 active refresh token families revokes both old tokens, rejects password login, and keeps the new Google session valid.

**Verification:**
- [x] Tests pass: `pnpm --filter @arb/api test -- src/modules/identity/tests/auth.controller.spec.ts src/modules/identity/tests/google-oauth.service.spec.ts`
- [ ] Integration test (requires Postgres/Redis; local Docker offline — runs in PR CI): `pnpm --filter @arb/api test -- src/modules/identity/tests/identity.integration.spec.ts`
- [x] Build succeeds: `pnpm --filter @arb/api typecheck`

**Dependencies:** None (disjoint files from Task 1)

**Files likely touched:**
- `apps/api/src/modules/identity/tests/auth.controller.spec.ts`
- `apps/api/src/modules/identity/tests/google-oauth.service.spec.ts`
- `apps/api/src/modules/identity/tests/identity.integration.spec.ts`

**Estimated scope:** Medium (3 files)

---

## Task 3: Fix verified production bugs in `@arb/metadata`

**Description:** Fix the four verified production bugs from the `2026-12-22..25` audit: evict failed CCXT clients from `clientCache` when `loadMarkets()` rejects, track `NotSupported` plural `fetchTradingFees()` (`bybit`) and fall back to singular `fetchTradingFee()` on plural errors (`bybit`, `bitget`), configure `adjustForTimeDifference: true` + `recvWindow: 10000` for `mexc`, and add bounded `Retry-After` HTTP `429` cooldown in `AwesomeApiFxAdapter`.

**Acceptance criteria:**
- [x] `CcxtMetadataAdapter` evicts `exchange` from `clientCache` when `loadMarkets()` throws while still running `fetchCurrencies()` on the current cycle; next cycle calls `clientFactory` again.
- [x] `CcxtMetadataAdapter` skips plural `fetchTradingFees()` on subsequent cycles after `NotSupported` and falls back to singular `fetchTradingFee()` in the same cycle when supported.
- [x] `buildCcxtClientConfig()` includes `adjustForTimeDifference: true` and `recvWindow: 10000` in `options`.
- [x] `AwesomeApiFxAdapter` enforces HTTP `429` cooldown (clamped `60s..15m`, default `5m`, honoring `Retry-After` seconds or HTTP-date) without making outbound HTTP calls while cooling down.
- [x] Unit tests cover all four fixes and pass.

**Verification:**
- [x] Tests pass: `pnpm --filter @arb/metadata test`
- [x] Build succeeds: `pnpm --filter @arb/metadata typecheck`

**Dependencies:** None

**Files likely touched:**
- `apps/metadata/src/infra/ccxt/ccxt-metadata.adapter.ts`
- `apps/metadata/src/infra/ccxt/ccxt-metadata.adapter.spec.ts`
- `apps/metadata/src/infra/fx/awesomeapi-fx.adapter.ts`
- `apps/metadata/src/application/sync-fx-rate.use-case.spec.ts`

**Estimated scope:** Medium (4 files)

---

## Task 4: Close web auth test gap `m6` (`@arb/web`)

**Description:** In `apps/web/src/features/auth/auth.spec.tsx`, update the `'re-translates oauth_error banner on locale change and clears it on successful submit'` test to mock `/v1/users/me/preferences` with HTTP `200` (preventing unintended `clearLocalSession()`) and assert `/v1/auth/login` was called with `POST`.

**Acceptance criteria:**
- [x] `/v1/users/me/preferences` returns `200` JSON preferences in the test mock.
- [x] Test asserts `fetchMock` was called with `/v1/auth/login` and `{ method: 'POST' }`.

**Verification:**
- [x] Tests pass: `pnpm --filter @arb/web test -- src/features/auth/auth.spec.tsx`
- [x] Build succeeds: `pnpm --filter @arb/web typecheck`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/features/auth/auth.spec.tsx`

**Estimated scope:** XS (1 file)

---

## Checkpoint: After Tasks 1–4
- [x] All four parallel subagents reported completion with zero file conflicts
- [x] All scoped unit tests pass

---

## Task 5: Full validation gates

**Description:** Run unit tests, typecheck, lint, prettier check, and build across `@arb/api`, `@arb/metadata`, and `@arb/web`. Verify `git diff` touches only scoped files and never includes `.env` or untracked `.github/*` folders.

**Acceptance criteria:**
- [x] Typecheck, lint, prettier check, and build exit `0` across `@arb/api`, `@arb/metadata`, `@arb/web`.
- [x] All unit tests pass; integration test status clearly documented (if Docker Postgres/Redis remains offline).

**Verification:**
- [x] `pnpm --filter @arb/api --filter @arb/metadata --filter @arb/web typecheck lint build`
- [x] `pnpm exec prettier --check <all-changed-files>`

**Dependencies:** Tasks 1–4

**Files likely touched:** None (fixes only if a gate fails)

**Estimated scope:** Small

---

## Task 6: Commit, push, and open PR against `main`

**Description:** Stage only the task files (explicit paths), commit on `fix/prod-audit-oauth-revocation-test-gaps`, push to `origin`, and open a PR against `main` via `gh pr create --base main` including the read-only VPS audit summary, bug fixes, atomic revocation details, `M1`/`m1`–`m6` test matrix, and verification output.

**Acceptance criteria:**
- [ ] Only scoped files are committed; `.github/agents/`, `.github/hooks/`, `.github/skills/` remain untracked and excluded.
- [ ] PR is open against `main` with clear summary and test verification notes.

**Verification:**
- [ ] `git status` shows clean working tree aside from pre-existing untracked `.github/*` dirs
- [ ] `gh pr view` returns the opened PR URL

**Dependencies:** Task 5

**Files likely touched:** None (git/GitHub operation)

**Estimated scope:** Small
