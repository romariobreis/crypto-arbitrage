# Implementation Plan: Production Audit Fixes, Atomic Google-Link Token Revocation & PR #12 Test Hardening

Source spec: [spec/en/SPEC-prod-audit-oauth-hardening.md](../spec/en/SPEC-prod-audit-oauth-hardening.md)
Task list: [tasks/todo.md](./todo.md)

## Overview

Fix four verified production bugs in `apps/metadata` discovered during the read-only VPS audit (`2026-12-22` to `2026-12-25`), make refresh token revocation atomic with password clearing in `linkGoogleAccount()`, and close PR #12 Round 3 test gaps `M1` and `m1`–`m6`.

## Architecture Decisions

1. **Transaction boundary in `PrismaUserRepository.linkGoogleAccount()`**: Execute `tx.user.update` (`googleId`, `passwordHash: null`, optional `avatarUrl`) and `tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })` inside a single `this.prisma.$transaction(...)`. Keeps `UserRepositoryPort` signature stable and guarantees no half-linked state leaves pre-link sessions alive.
2. **Race guard in `LoginWithGoogleUseCase.execute()`**: When `findByGoogleId()` misses but `findByEmail()` returns a user whose `googleId === input.googleId`, reuse that entity without calling `linkGoogleAccount()` so already-linked Google sessions are not revoked.
3. **CCXT cache eviction instead of `loadMarkets(true)` retry loop**: Delete the failed exchange client from `this.clientCache` on `loadMarkets()` rejection so the next 5-minute sync builds a clean client free of CCXT's permanently rejected `marketsLoading` promise, while preserving current-cycle fallback to `client.fetchCurrencies()`.
4. **Generic plural-to-singular trading fee fallback**: Track `unsupportedPluralFees = new Set<ExchangeId>()` when `fetchTradingFees()` throws `NotSupported` (`bybit`), and fall back to `fetchSingleTradingFee(client)` on any plural `fetchTradingFees()` failure (`bybit`, `bitget`) before falling back to static/default taker fee.
5. **Time-skew options in `buildCcxtClientConfig()`**: Add `adjustForTimeDifference: true` and `recvWindow: 10000` inside `options` to eliminate MEXC `code: 700003` errors while remaining safe for Binance and Bybit.
6. **Bounded AwesomeAPI HTTP 429 cooldown**: Track `awesomeApiCooldownUntilMs` using the injected `Clock`, honoring `Retry-After` (delta seconds or HTTP-date) clamped to `[60_000ms, 15 * 60_000ms]` with a `5 * 60_000ms` default.
7. **Zero-overlap parallel execution**: Partition edits across four disjoint file sets so four subagents implement in parallel with zero merge conflicts.

## Dependency Graph & Parallelization

- **Wave 1 (Parallel — disjoint files):**
  - Task 1 (Subagent A): Atomic Google-link revocation (`login-with-google.use-case.ts`, `prisma-user.repository.ts`, `in-memory-ports.ts`, `identity.use-cases.spec.ts`, `prisma-user.repository.spec.ts`).
  - Task 2 (Subagent B): PR #12 Round 3 API test gaps `M1`, `m1`–`m5` + Google-link revocation integration test (`auth.controller.spec.ts`, `google-oauth.service.spec.ts`, `identity.integration.spec.ts`).
  - Task 3 (Subagent C): Metadata prod fixes (`ccxt-metadata.adapter.ts`, `ccxt-metadata.adapter.spec.ts`, `awesomeapi-fx.adapter.ts`, `sync-fx-rate.use-case.spec.ts`).
  - Task 4 (Subagent D): Web auth test gap `m6` (`auth.spec.tsx`).
- **Wave 2 (Sequential — verification & delivery):**
  - Task 5: Run unit tests, typecheck, lint, prettier check, and build across `@arb/api`, `@arb/metadata`, `@arb/web`; note Postgres integration test availability (Docker offline locally).
  - Task 6: Stage only scoped files, commit, push branch, and open PR via `gh pr create --base main`.

## Task List

### Phase 1: Parallel Implementation
- [ ] Task 1: Atomic refresh token revocation on Google account link (`@arb/api`)
- [ ] Task 2: Close API test gaps `M1` and `m1`–`m5` + Google-link integration test (`@arb/api`)
- [ ] Task 3: Fix CCXT poisoned cache, plural fee fallback, MEXC recvWindow, and AwesomeAPI 429 cooldown (`@arb/metadata`)
- [ ] Task 4: Fix web login submit test mock/assertion `m6` (`@arb/web`)

### Checkpoint: Implementation Complete
- [ ] All four subagents finished cleanly with zero conflicts and scoped diffs

### Phase 2: Verification & PR Delivery
- [ ] Task 5: Run full validation suite (tests, typecheck, lint, prettier, build)
- [ ] Task 6: Commit scoped files, push branch, and open PR against `main`

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Local Docker Desktop is stopped (ports `5433`/`6379` closed), blocking live Postgres run of `identity.integration.spec.ts` | Med | Keep unit tests runnable without Docker (`auth.controller.spec.ts`, `prisma-user.repository.spec.ts`, `identity.use-cases.spec.ts`, `google-oauth.service.spec.ts`), typecheck/lint/prettier-check `identity.integration.spec.ts`, explicitly disclose in PR description that CI runs the live Postgres integration suite. |
| Updating `buildCcxtClientConfig()` breaks existing exact-equality test | Low | Update the explicit `toEqual` / `toMatchObject` assertions in `ccxt-metadata.adapter.spec.ts` in the same task. |
| Subagent accidentally mutates `process.env` without cleanup | Low | Enforce `try/finally` restoration of `FRONTEND_URL` and `CORS_ORIGINS` (deleting keys that were originally `undefined`). |
| Untracked `.github/agents/`, `.github/hooks/`, `.github/skills/` committed | High | Stage explicit file paths only — never `git add -A` or `git add .`. |

## Open Questions

- None blocking implementation; VPS DNS tuning and Caddy access logging remain deferred pending user confirmation.
