# Task Checklist: Spot × Spot Crypto Arbitrage Platform (V1)

Plan: [plan.md](./plan.md)

---

## Phase 1: Foundation (`SPEC-foundation.md`)

### Task 1: Bootstrap monorepo workspace, TypeScript strict config, ESLint/Prettier & `.env.example`
**Description:** Initialize the `pnpm` + Turborepo monorepo root with shared TypeScript strict configuration (`strict: true`, `noUncheckedIndexedAccess: true`), ESLint 9 flat config (including Hexagonal boundary rules forbidding `infra/` imports inside `domain/`), Prettier formatting, and `.env.example`.
**Acceptance criteria:**
- [x] `pnpm-workspace.yaml`, `turbo.json`, root `package.json`, `tsconfig.base.json`, ESLint/Prettier configs and `.env.example` exist.
- [x] `pnpm turbo run lint typecheck` exits `0` on the empty workspace.
**Verification:**
- [x] Tests pass: N/A (config task)
- [x] Build succeeds: `pnpm turbo run lint typecheck`
- [ ] Manual check: Verify Hexagonal boundary lint rule flags an `infra/` import inside a sample `domain/` path.
**Dependencies:** None
**Files likely touched:**
- `package.json`
- `pnpm-workspace.yaml`
- `turbo.json`
- `tsconfig.base.json`
- `.env.example`
**Estimated scope:** Medium (3-5 files)

### Task 2: Create `@arb/domain` and `@arb/config` packages with unit tests (≥90% coverage)
**Description:** Implement `packages/domain` (`EXCHANGE_IDS` for the 10 exchanges, `NormalizedPair` value object, base Hexagonal ports `Clock`, `Logger`, `EventBus`) and `packages/config` (Zod-based `loadEnv` fail-fast helper with secret masking), plus Vitest unit tests.
**Acceptance criteria:**
- [x] `@arb/domain` exports the 10 canonical `EXCHANGE_IDS` and pure pair/port types with zero I/O dependencies.
- [x] `@arb/config` throws an explicit, secret-masked error when required env vars are missing or invalid.
- [x] Unit test coverage is ≥ 90% in both packages.
**Verification:**
- [x] Tests pass: `pnpm --filter @arb/domain --filter @arb/config test -- --coverage`
- [x] Build succeeds: `pnpm --filter @arb/domain --filter @arb/config build`
- [x] Manual check: Confirm `packages/domain/package.json` has zero runtime dependencies.
**Dependencies:** Task 1
**Files likely touched:**
- `packages/domain/src/index.ts`
- `packages/domain/src/domain.spec.ts`
- `packages/config/src/index.ts`
- `packages/config/src/config.spec.ts`
**Estimated scope:** Medium (3-5 files)

### Task 3: Create `@arb/contracts` package (Redis keys/channels + Zod event schemas + unit tests ≥90%)
**Description:** Implement `packages/contracts` defining `REDIS_CHANNELS`, `REDIS_KEYS`, and Zod schemas (`NormalizedTickEventSchema`, `ExchangeMetadataSnapshotSchema`, `OpportunityEventSchema`, `DepthBandResultSchema`, `ExchangeHealthSchema`) with positive/negative validation tests.
**Acceptance criteria:**
- [x] All Redis channels/keys and Zod event schemas match `SPEC-foundation.md`.
- [x] Valid and invalid payloads are tested with ≥ 90% coverage.
**Verification:**
- [x] Tests pass: `pnpm --filter @arb/contracts test -- --coverage`
- [x] Build succeeds: `pnpm --filter @arb/contracts build typecheck`
- [x] Manual check: Verify `NormalizedTickEventSchema` rejects negative prices and malformed pair strings.
**Dependencies:** Task 2
**Files likely touched:**
- `packages/contracts/src/redis-keys.ts`
- `packages/contracts/src/events/tick.event.ts`
- `packages/contracts/src/events/opportunity.event.ts`
- `packages/contracts/src/events/metadata.event.ts`
- `packages/contracts/src/contracts.spec.ts`
**Estimated scope:** Medium (3-5 files)

### Task 4: Create `infra/docker-compose.dev.yml`, `@arb/database` base Prisma setup & PR CI workflow
**Description:** Set up `infra/docker-compose.dev.yml` (PostgreSQL 16 + Redis 7 with healthchecks), `packages/database` (Prisma 6 schema + initial migration + shared client export), and `.github/workflows/ci.yml` running lint, typecheck, build, and tests on PRs.
**Acceptance criteria:**
- [ ] `docker compose -f infra/docker-compose.dev.yml up -d` starts Postgres 16 and Redis 7 in `healthy` state. *(Pending: Docker Desktop daemon not running)*
- [x] `pnpm --filter @arb/database prisma:generate` and `prisma:validate` succeed; `prisma:migrate:dev` pending Docker Desktop.
- [x] `.github/workflows/ci.yml` defines `lint`, `typecheck`, `build`, and `test` jobs on `pull_request`.
**Verification:**
- [x] Tests pass: `pnpm -r --if-present run test -- --coverage`
- [x] Build succeeds: `pnpm turbo run build typecheck lint`
- [ ] Manual check: `docker compose -f infra/docker-compose.dev.yml ps` shows both services `healthy`. *(Pending: Docker Desktop)*
**Dependencies:** Task 3
**Files likely touched:**
- `infra/docker-compose.dev.yml`
- `packages/database/prisma/schema.prisma`
- `packages/database/src/index.ts`
- `.github/workflows/ci.yml`
**Estimated scope:** Medium (3-5 files)

### Checkpoint 1: After Tasks 1–4 (Foundation)
- [x] `pnpm turbo run build typecheck lint` + `pnpm -r --if-present run test -- --coverage` exits `0`
- [x] `@arb/domain`, `@arb/contracts`, `@arb/config` coverage ≥ 90%
- [ ] Local Postgres 16 + Redis 7 healthy and Prisma initial migration applied *(Pending: start Docker Desktop)*

---

## Phase 2: Identity (`SPEC-identity.md`)

### Task 5: Add `User`, `RefreshToken`, `UserPreference` Prisma models & NestJS+Fastify API bootstrap (`/v1/health`)
**Description:** Extend `packages/database/prisma/schema.prisma` with `User`, `RefreshToken`, and `UserPreference` models, run migration `add_identity_models`, and bootstrap `apps/api` using NestJS 11 + Fastify adapter with global Zod validation, CORS (`credentials: true`), `@nestjs/throttler`, and `GET /v1/health`.
**Acceptance criteria:**
- [ ] Migration `add_identity_models` applies cleanly to PostgreSQL 16.
- [ ] `apps/api` boots on Fastify and `GET /v1/health` returns `200` verifying Postgres + Redis connectivity.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- health`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck`
- [ ] Manual check: `curl localhost:3000/v1/health` returns `{ status: "ok" }`.
**Dependencies:** Task 4
**Files likely touched:**
- `packages/database/prisma/schema.prisma`
- `apps/api/src/main.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/modules/health/health.controller.ts`
**Estimated scope:** Medium (3-5 files)

### Task 6: Implement email/password auth (Argon2id, JWT 15m, `HttpOnly` refresh token rotation & reuse detection)
**Description:** Build the Hexagonal `identity` domain/ports, Argon2id password hasher, JWT access token (15m) + SHA-256 refresh token (7d `HttpOnly` cookie) rotation with family reuse detection, and `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/refresh` endpoints.
**Acceptance criteria:**
- [ ] `register` and `login` issue a 15m JWT `accessToken` and set an `HttpOnly` `refreshToken` cookie.
- [ ] `refresh` rotates the token; reusing an already-rotated token revokes the entire token family and returns `401`.
- [ ] Rate limiting is active on `/v1/auth/login` and `/v1/auth/register`.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- src/modules/identity`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck`
- [ ] Manual check: Verify `passwordHash` and `refreshToken` never appear in JSON responses.
**Dependencies:** Task 5
**Files likely touched:**
- `apps/api/src/modules/identity/domain/ports/user-repository.port.ts`
- `apps/api/src/modules/identity/application/use-cases/login-with-password.use-case.ts`
- `apps/api/src/modules/identity/application/use-cases/refresh-session.use-case.ts`
- `apps/api/src/modules/identity/infra/http/auth.controller.ts`
- `apps/api/src/modules/identity/tests/identity.integration.spec.ts`
**Estimated scope:** Medium (3-5 files)

### Task 7: Implement Google OAuth2 login flow (`/v1/auth/google`, `/callback`), `/v1/auth/me` & `/v1/auth/logout`
**Description:** Implement `GET /v1/auth/google` and `/v1/auth/google/callback` (creating or linking an existing account by verified email), `GET /v1/auth/me` (protected by `JwtAuthGuard`), and `POST /v1/auth/logout` (revoking refresh token and clearing cookie).
**Acceptance criteria:**
- [ ] Google OAuth2 callback creates or links user by email, sets `HttpOnly` refresh cookie, and redirects to frontend.
- [ ] `GET /v1/auth/me` returns user profile with valid JWT and `401` without it; `POST /v1/auth/logout` revokes session.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- src/modules/identity`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck`
- [ ] Manual check: Test `login-with-google` use case with mocked Google profile matching existing email.
**Dependencies:** Task 6
**Files likely touched:**
- `apps/api/src/modules/identity/application/use-cases/login-with-google.use-case.ts`
- `apps/api/src/modules/identity/infra/http/google-oauth.strategy.ts`
- `apps/api/src/modules/identity/infra/http/jwt-auth.guard.ts`
- `apps/api/src/modules/identity/infra/http/auth.controller.ts`
**Estimated scope:** Medium (3-5 files)

### Task 8: Implement user preferences endpoints (`GET/PATCH /v1/users/me/preferences`)
**Description:** Implement `GET /v1/users/me/preferences` and `PATCH /v1/users/me/preferences` with Zod validation for `theme` (`dark` | `light`), `locale` (`pt-BR` | `en`), `disabledRoutes` (`"buy:sell"` strings), and `favoritePairs` (`"BASE-QUOTE"` strings).
**Acceptance criteria:**
- [ ] Authenticated users can read and partially update their preferences in PostgreSQL.
- [ ] Invalid theme/locale/route formats return `400 Bad Request`.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- src/modules/identity --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck lint`
- [ ] Manual check: Coverage in `apps/api/src/modules/identity/` ≥ 85%.
**Dependencies:** Task 7
**Files likely touched:**
- `apps/api/src/modules/identity/application/use-cases/update-preferences.use-case.ts`
- `apps/api/src/modules/identity/infra/http/preferences.controller.ts`
- `apps/api/src/modules/identity/tests/preferences.integration.spec.ts`
**Estimated scope:** Medium (3-5 files)

### Checkpoint 2: After Tasks 5–8 (Identity)
- [ ] All identity unit + Postgres integration tests pass (coverage ≥ 85%)
- [ ] JWT + refresh rotation + Google OAuth2 + preferences endpoints verified

---

## Phase 3: Market Ingestion (`SPEC-market-ingestion.md`)

### Task 9: Scaffold `apps/ingestion` Hexagonal core (`PairNormalizer`, `FailoverStateMachine`, `RedisTickPublisher`, `mock` feed)
**Description:** Create `apps/ingestion` Hexagonal structure with `MarketDataSourcePort`, `PairNormalizerService` (normalizing `BTCUSDT`, `BTC_USDT`, `BTC-USDT`, `XBT/USDT` → `BTC-USDT` for `USDT`/`USDC`/`USD` quotes), `FailoverStateMachine`, `RedisTickPublisherAdapter`, and `DeterministicFeedAdapter` (`INGESTION_MODE=mock`).
**Acceptance criteria:**
- [ ] `PairNormalizerService` normalizes symbol formats across all 10 exchanges including Kraken `XBT → BTC`.
- [ ] `INGESTION_MODE=mock` publishes valid `NormalizedTickEvent` payloads to `arb:cache:ticks:{exchange}` and `arb:ticks`.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/ingestion test -- pair-normalizer`
- [ ] Build succeeds: `pnpm --filter @arb/ingestion build typecheck`
- [ ] Manual check: Run `INGESTION_MODE=mock` against local Redis and inspect `arb:cache:ticks:binance`.
**Dependencies:** Task 4
**Files likely touched:**
- `apps/ingestion/src/domain/ports/market-data-source.port.ts`
- `apps/ingestion/src/domain/services/pair-normalizer.service.ts`
- `apps/ingestion/src/domain/services/failover-state-machine.ts`
- `apps/ingestion/src/infra/mock/deterministic-feed.adapter.ts`
- `apps/ingestion/src/infra/redis/redis-tick-publisher.adapter.ts`
**Estimated scope:** Medium (3-5 files)

### Task 10: Implement direct WS connectors batch 1 (Binance, OKX, Bybit, Gate.io, Coinbase) + fixture tests
**Description:** Implement direct `ws` Spot bookTicker/ticker connectors with exponential backoff (`1s → 16s` + jitter) and heartbeat for Binance, OKX, Bybit, Gate.io, and Coinbase, plus offline unit tests using recorded JSON fixtures.
**Acceptance criteria:**
- [ ] All 5 connectors parse real JSON fixtures into valid `NormalizedTickEvent` objects without network calls in tests.
- [ ] Invalid/heartbeat messages are safely ignored without crashing the socket loop.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/ingestion test -- batch1`
- [ ] Build succeeds: `pnpm --filter @arb/ingestion build typecheck`
- [ ] Manual check: Verify reconnect backoff sequence in unit test.
**Dependencies:** Task 9
**Files likely touched:**
- `apps/ingestion/src/infra/ws/binance-ws.connector.ts`
- `apps/ingestion/src/infra/ws/okx-ws.connector.ts`
- `apps/ingestion/src/infra/ws/bybit-ws.connector.ts`
- `apps/ingestion/src/infra/ws/gateio-ws.connector.ts`
- `apps/ingestion/src/infra/ws/coinbase-ws.connector.ts`
**Estimated scope:** Medium (5 files)

### Task 11: Implement direct WS connectors batch 2 (Bitget, Kraken, KuCoin, MEXC, Crypto.com) + fixture tests
**Description:** Implement direct `ws` Spot connectors (including KuCoin's public WS token bootstrap) for Bitget, Kraken, KuCoin, MEXC, and Crypto.com, plus offline fixture unit tests.
**Acceptance criteria:**
- [ ] All 5 connectors parse real JSON fixtures into valid `NormalizedTickEvent` objects.
- [ ] KuCoin connector handles public bullet-public token acquisition and ping/pong.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/ingestion test -- batch2`
- [ ] Build succeeds: `pnpm --filter @arb/ingestion build typecheck`
- [ ] Manual check: Confirm all 10 `EXCHANGE_IDS` have a registered WS connector.
**Dependencies:** Task 9
**Files likely touched:**
- `apps/ingestion/src/infra/ws/bitget-ws.connector.ts`
- `apps/ingestion/src/infra/ws/kraken-ws.connector.ts`
- `apps/ingestion/src/infra/ws/kucoin-ws.connector.ts`
- `apps/ingestion/src/infra/ws/mexc-ws.connector.ts`
- `apps/ingestion/src/infra/ws/cryptocom-ws.connector.ts`
**Estimated scope:** Medium (5 files)

### Task 12: Implement CCXT REST failover, direct REST fallback, 60s volume refresh & `arb:health:{exchange}` reporter
**Description:** Implement `CcxtRestFallbackAdapter` (`fetchTickers` every 5s when WS >15s stale), `DirectRestFallbackAdapter`, 60s 24h volume seed/refresh, and `ExchangeIngestionOrchestrator` publishing `arb:health:{exchange}` every 5s (`healthy`/`degraded`/`down`).
**Acceptance criteria:**
- [ ] Simulated WS stall (>15s) transitions exchange to `ccxt_rest_fallback` within 16s and recovers to `ws_direct` after 10s of stable WS ticks.
- [ ] Total outage (>30s) marks `arb:health:{exchange}` as `down`.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/ingestion test -- --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/ingestion build typecheck lint`
- [ ] Manual check: Coverage in `apps/ingestion/src/domain/` and `application/` ≥ 85%.
**Dependencies:** Task 10, Task 11
**Files likely touched:**
- `apps/ingestion/src/infra/failover/ccxt-rest-fallback.adapter.ts`
- `apps/ingestion/src/infra/failover/direct-rest-fallback.adapter.ts`
- `apps/ingestion/src/application/exchange-ingestion-orchestrator.ts`
- `apps/ingestion/src/main.ts`
**Estimated scope:** Medium (3-5 files)

### Checkpoint 3: After Tasks 9–12 (Market Ingestion)
- [ ] All 10 exchange WS fixtures and failover state machine tests pass (coverage ≥ 85%)
- [ ] `INGESTION_MODE=mock` and live health reporter verified against Redis

---

## Phase 4: Exchange Metadata (`SPEC-exchange-metadata.md`)

### Task 13: Add `ExchangeCoinMetadata` Prisma model & `apps/metadata` Hexagonal core (`NetworkNormalizer`, fallback table, Redis+Postgres repo)
**Description:** Add `ExchangeCoinMetadata` to Prisma schema (unique `(exchange, coin)`), run migration, and implement `apps/metadata` Hexagonal core including declarative `NetworkNormalizerService` (`ERC20`, `TRC20`, `BEP20`, `SOL`, `ARBITRUM`, etc.), conservative fallback table (`DEFAULT_TAKER_RATE=0.001`, `DEFAULT_WITHDRAWAL_USD=5.0`), and Postgres/Redis repositories.
**Acceptance criteria:**
- [ ] `NetworkNormalizerService` maps heterogeneous exchange network names to canonical codes.
- [ ] Missing/expired snapshots fall back to conservative values with `estimated: true`.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/metadata test -- network-normalizer`
- [ ] Build succeeds: `pnpm --filter @arb/metadata build typecheck`
- [ ] Manual check: Prisma migration for `ExchangeCoinMetadata` applies cleanly.
**Dependencies:** Task 4
**Files likely touched:**
- `packages/database/prisma/schema.prisma`
- `apps/metadata/src/domain/services/network-normalizer.service.ts`
- `apps/metadata/src/infra/ccxt/conservative-fallback.table.ts`
- `apps/metadata/src/infra/persistence/prisma-metadata.repository.ts`
- `apps/metadata/src/infra/redis/redis-metadata-cache.adapter.ts`
**Estimated scope:** Medium (3-5 files)

### Task 14: Implement CCXT read-only metadata sync (5m cycle, 4 concurrent, 60m preservation) & USDT/BRL FX sync
**Description:** Implement `CcxtMetadataAdapter` (using optional read-only API keys from `.env`, concurrency ≤4, 10s timeout/exchange), `SyncExchangeMetadataUseCase` (5m cycle, 60m stale snapshot preservation), and `AwesomeApiFxAdapter` (60s `USDT/BRL` sync with Binance fallback to `arb:cache:fx:usdt-brl`).
**Acceptance criteria:**
- [ ] Sync respects concurrency ≤ 4 and 10s timeout per exchange without one failure aborting others.
- [ ] Failed exchange preserves valid snapshot up to 60 min before setting `estimated: true`.
- [ ] `arb:cache:fx:usdt-brl` updates with AwesomeAPI primary and Binance fallback.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/metadata test -- --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/metadata build typecheck lint`
- [ ] Manual check: Coverage in `apps/metadata/src/domain/` and `application/` ≥ 85%.
**Dependencies:** Task 13
**Files likely touched:**
- `apps/metadata/src/infra/ccxt/ccxt-metadata.adapter.ts`
- `apps/metadata/src/application/sync-exchange-metadata.use-case.ts`
- `apps/metadata/src/infra/fx/awesomeapi-fx.adapter.ts`
- `apps/metadata/src/application/sync-fx-rate.use-case.ts`
- `apps/metadata/src/main.ts`
**Estimated scope:** Medium (3-5 files)

### Checkpoint 4: After Tasks 13–14 (Exchange Metadata)
- [ ] Metadata unit + Postgres/Redis integration tests pass (coverage ≥ 85%)
- [ ] Network normalization, 60m preservation, conservative fallback & USDT/BRL verified

---

## Phase 5: Arbitrage Engine (`SPEC-arbitrage-engine.md`)

### Task 15: Implement pure Spot × Spot spread, network intersection & net profit calculators (TDD, ≥90% coverage)
**Description:** Using TDD, implement `RouteEvaluatorService` (staleness >30s discard, >50% outlier guard, 90 directed routes) and `ArbitrageCalculatorService` (gross spread, active network intersection choosing cheapest withdrawal fee, `infeasibleReason` classification, net profit for `$1000` reference notional).
**Acceptance criteria:**
- [ ] Gross spread, taker buy/sell fees, withdrawal fee USD, and net profit match exact formulas in `SPEC-arbitrage-engine.md`.
- [ ] Routes without an active common network set `executable: false` with `NO_COMMON_NETWORK` | `WITHDRAW_SUSPENDED` | `DEPOSIT_SUSPENDED`.
- [ ] Unit test coverage ≥ 90%.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/arbitrage-engine test -- calculator`
- [ ] Build succeeds: `pnpm --filter @arb/arbitrage-engine build typecheck`
- [ ] Manual check: Verify outlier >50% and stale >30s ticks are excluded.
**Dependencies:** Task 12, Task 14
**Files likely touched:**
- `apps/arbitrage-engine/src/domain/arbitrage-calculator.service.ts`
- `apps/arbitrage-engine/src/domain/route-evaluator.service.ts`
- `apps/arbitrage-engine/src/domain/arbitrage-calculator.service.spec.ts`
**Estimated scope:** Medium (3 files)

### Task 16: Implement VWAP depth calculator (`$1k/$5k/$10k`, `bookExhausted`) & cached CCXT order book adapter (4m cache + singleflight)
**Description:** Implement `VwapDepthCalculatorService` (consuming asks on buy and bids on sell across `DEPTH_BANDS_USD`, distinguishing `insufficientLiquidity` from `bookExhaustedBuy`/`bookExhaustedSell`), `CcxtOrderBookAdapter` (4m Redis cache + direct REST fallback), and `EnrichDepthUseCase` (20s depth cache + singleflight + `DEPTH_TOP_N=5` + 1500ms timeout).
**Acceptance criteria:**
- [ ] VWAP calculation accurately handles full fill, partial fill (`insufficientLiquidity: true`), and exchange level truncation (`bookExhausted: true`).
- [ ] Concurrent depth requests for the same `(exchange, pair)` collapse via singleflight and never fail the opportunity pipeline.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/arbitrage-engine test -- vwap`
- [ ] Build succeeds: `pnpm --filter @arb/arbitrage-engine build typecheck`
- [ ] Manual check: Verify `DEPTH_ENABLED=false` kill switch omits `depth` cleanly.
**Dependencies:** Task 15
**Files likely touched:**
- `apps/arbitrage-engine/src/domain/vwap-depth-calculator.service.ts`
- `apps/arbitrage-engine/src/application/enrich-depth.use-case.ts`
- `apps/arbitrage-engine/src/infra/orderbook/ccxt-orderbook.adapter.ts`
- `apps/arbitrage-engine/src/infra/orderbook/exchange-book-limits.ts`
**Estimated scope:** Medium (3-5 files)

### Task 17: Wire `apps/arbitrage-engine` Redis subscriber (150–200ms debounce), publisher & optional `OpportunitySnapshot` persistence
**Description:** Wire `RedisTickSubscriberAdapter` (150–200ms per-pair debounce), `EvaluatePairOpportunitiesUseCase`, `RedisOpportunityPublisherAdapter` (`arb:cache:opportunities` + `arb:opportunities` Pub/Sub), and optional 60s `OpportunitySnapshot` persistence in Prisma when `ENABLE_SNAPSHOT_PERSISTENCE=true`.
**Acceptance criteria:**
- [ ] Tick bursts on the same pair coalesce within 150–200ms and publish updated opportunities to Redis.
- [ ] `apps/arbitrage-engine` runs end-to-end against `INGESTION_MODE=mock` and local Redis.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/arbitrage-engine test -- --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/arbitrage-engine build typecheck lint`
- [ ] Manual check: Coverage in `domain/` and `application/` ≥ 90%.
**Dependencies:** Task 16
**Files likely touched:**
- `packages/database/prisma/schema.prisma`
- `apps/arbitrage-engine/src/application/evaluate-pair-opportunities.use-case.ts`
- `apps/arbitrage-engine/src/infra/redis/redis-tick-subscriber.adapter.ts`
- `apps/arbitrage-engine/src/infra/redis/redis-opportunity-publisher.adapter.ts`
- `apps/arbitrage-engine/src/main.ts`
**Estimated scope:** Medium (3-5 files)

### Checkpoint 5: After Tasks 15–17 (Arbitrage Engine)
- [ ] Arbitrage engine domain/application coverage ≥ 90%
- [ ] Mock ingestion → arbitrage engine → Redis `arb:opportunities` flow verified

---

## Phase 6: API Gateway (`SPEC-api-gateway.md`)

### Task 18: Implement `GET /v1/arbitrage` (filters + 5 KPIs), `GET /v1/arbitrage/:id` (on-demand depth) & 10-exchange URL builder
**Description:** Build `apps/api/src/modules/arbitrage/` with `GET /v1/arbitrage` (filtering by `disabledRoutes`, `search`, `spreadMin`, `volumeMin`, `networkMatch`, `onlyFavorites`, sorting, and 5 KPI summaries), `GET /v1/arbitrage/:id` (guaranteed on-demand `depth` calculation, `404` if missing), and `ExchangeUrlBuilderService` generating direct Spot trade URLs for all 10 exchanges.
**Acceptance criteria:**
- [ ] All query filters combine with AND logic and KPIs reflect filtered/active routes (`N / 90`).
- [ ] `ExchangeUrlBuilderService` generates valid trade URLs for all 10 exchanges.
- [ ] `GET /v1/arbitrage/:id` returns `404` when ID is absent and always attempts `depth` enrichment.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- arbitrage`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck`
- [ ] Manual check: Verify `app.inject()` tests with JWT auth guard.
**Dependencies:** Task 8, Task 17
**Files likely touched:**
- `apps/api/src/modules/arbitrage/domain/services/opportunity-filter.service.ts`
- `apps/api/src/modules/arbitrage/domain/services/exchange-url-builder.service.ts`
- `apps/api/src/modules/arbitrage/application/list-opportunities.use-case.ts`
- `apps/api/src/modules/arbitrage/application/get-opportunity-detail.use-case.ts`
- `apps/api/src/modules/arbitrage/infra/http/arbitrage.controller.ts`
**Estimated scope:** Medium (5 files)

### Task 19: Implement `GET /v1/arbitrage/stream` (SSE live updates, initial snapshot, 15s heartbeat, `X-Accel-Buffering: no`)
**Description:** Add SSE endpoint `GET /v1/arbitrage/stream` in `ArbitrageController` emitting initial snapshot on connect, live updates from Redis `arb:opportunities`, 15s heartbeat comments, proper `X-Accel-Buffering: no` headers, per-user concurrent stream cap (5), and clean Redis listener cleanup on `close`.
**Acceptance criteria:**
- [ ] SSE response sets `Content-Type: text/event-stream`, `Cache-Control: no-cache`, and `X-Accel-Buffering: no`.
- [ ] Disconnecting the client immediately unsubscribes and releases resources without leaks.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- sse`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck`
- [ ] Manual check: `curl -N` receives initial event and heartbeat.
**Dependencies:** Task 18
**Files likely touched:**
- `apps/api/src/modules/arbitrage/infra/redis/redis-opportunity.adapter.ts`
- `apps/api/src/modules/arbitrage/infra/http/arbitrage.controller.ts`
- `apps/api/src/modules/arbitrage/tests/arbitrage.integration.spec.ts`
**Estimated scope:** Medium (3 files)

### Task 20: Implement `GET /v1/book`, `POST /v1/calculator/simulate`, `GET /v1/health/exchanges` & `GET /v1/fx/usdt-brl`
**Description:** Implement the remaining API Gateway endpoints: `GET /v1/book` (4m Redis cache), `POST /v1/calculator/simulate` (exact investment breakdown), `GET /v1/health/exchanges` (reading `arb:health:*`), and `GET /v1/fx/usdt-brl`.
**Acceptance criteria:**
- [ ] `POST /v1/calculator/simulate` returns exact `buyQty`, fees, `grossProfitUsd`, `netProfitUsd`, `netProfitPct`, and `executable`.
- [ ] `GET /v1/health/exchanges` returns health status and active source for all 10 exchanges.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/api test -- --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/api build typecheck lint`
- [ ] Manual check: Coverage in `apps/api/src/modules/arbitrage/` ≥ 85%.
**Dependencies:** Task 18
**Files likely touched:**
- `apps/api/src/modules/arbitrage/application/simulate-profit.use-case.ts`
- `apps/api/src/modules/arbitrage/infra/http/book.controller.ts`
- `apps/api/src/modules/arbitrage/infra/http/calculator.controller.ts`
- `apps/api/src/modules/arbitrage/infra/http/health.controller.ts`
**Estimated scope:** Medium (4 files)

### Checkpoint 6: After Tasks 18–20 (API Gateway)
- [ ] All REST + SSE integration tests pass (coverage ≥ 85%)
- [ ] All endpoints protected by JWT Guard (except `/v1/health` and `/v1/auth/*`)

---

## Phase 7: Web Dashboard (`SPEC-web-dashboard.md`)

### Task 21: Bootstrap `apps/web` (React 19, Vite, Tailwind, TanStack Query, i18n `pt-BR`/`en`, Theme dark/light, API client) & Login/Register pages
**Description:** Scaffold `apps/web` with React 19, Vite 6, Tailwind CSS v4, TanStack Query, React Router, `i18next` (`pt-BR` and `en` translation files), `ThemeProvider` (CSS variables dark/light without flash), `apiClient` (in-memory `accessToken` + automatic `401` refresh retry), and `/login` + `/register` pages (email/password + "Continue with Google").
**Acceptance criteria:**
- [ ] All visible UI strings use `t('...')` keys present in both `pt-BR.json` and `en.json`.
- [ ] Login/Register flows authenticate against `/v1/auth/*` and persist session across page reload via refresh cookie.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/web test -- auth`
- [ ] Build succeeds: `pnpm --filter @arb/web build typecheck`
- [ ] Manual check: Verify dark/light theme toggles cleanly with no flash on reload.
**Dependencies:** Task 20
**Files likely touched:**
- `apps/web/src/app/providers.tsx`
- `apps/web/src/shared/api/client.ts`
- `apps/web/src/shared/i18n/locales/pt-BR.json`
- `apps/web/src/shared/i18n/locales/en.json`
- `apps/web/src/features/auth/LoginPage.tsx`
**Estimated scope:** Medium (5 files)

### Task 22: Implement `AppShell` (top bar, exchange health popover), `KpiSummaryRow` & interactive `RouteMatrix10x10`
**Description:** Build `AppShell` (breadcrumb, `PT-BR`/`EN` selector, theme toggle, exchange health popover, user logout), `KpiSummaryRow` (5 KPI cards matching Print 1), and interactive `RouteMatrix10x10` (10×10 buy×sell grid, disabled diagonal, green dot for active opportunities, `Clear`/`Select all`, debounced `PATCH /v1/users/me/preferences`).
**Acceptance criteria:**
- [ ] Clicking matrix cells, `Clear`, or `Select all` updates active route count (`N / 90`) and persists preferences via API.
- [ ] Top bar language and theme switches persist to user preferences.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/web test -- RouteMatrix`
- [ ] Build succeeds: `pnpm --filter @arb/web build typecheck`
- [ ] Manual check: Keyboard navigation and contrast look crisp in both dark and light themes.
**Dependencies:** Task 21
**Files likely touched:**
- `apps/web/src/app/layouts/AppShell.tsx`
- `apps/web/src/features/dashboard/components/KpiSummaryRow.tsx`
- `apps/web/src/features/dashboard/components/RouteMatrix10x10.tsx`
- `apps/web/src/features/dashboard/components/RouteMatrix10x10.spec.tsx`
**Estimated scope:** Medium (4 files)

### Task 23: Implement `OpportunityFiltersBar`, `OpportunitiesTable` & `useArbitrageStream` SSE hook
**Description:** Build `DashboardPage` assembling `OpportunityFiltersBar` (search, `spreadMin` & `volumeMin` sliders, `Common network` & `Favorites` toggles), `OpportunitiesTable` (star favorite, Pair + `NEW` badge, Route, ASK→BID, Spread + depth summary `@ $1k · @ $5k · @ $10k`, 24h Liquidity bar, Networks, Net/1K USDT, Age, Actions), and `useArbitrageStream` SSE hook with live status pill and `USDT/BRL` badge.
**Acceptance criteria:**
- [ ] Table updates live via SSE `/v1/arbitrage/stream` and respects all active filters and matrix routes.
- [ ] Missing `depth` outside top-N is handled gracefully without UI errors.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/web test -- dashboard`
- [ ] Build succeeds: `pnpm --filter @arb/web build typecheck`
- [ ] Manual check: Visual alignment matches Print 1 layout.
**Dependencies:** Task 22
**Files likely touched:**
- `apps/web/src/features/dashboard/DashboardPage.tsx`
- `apps/web/src/features/dashboard/hooks/useArbitrageStream.ts`
- `apps/web/src/features/dashboard/components/OpportunityFiltersBar.tsx`
- `apps/web/src/features/dashboard/components/OpportunitiesTable.tsx`
**Estimated scope:** Medium (4 files)

### Task 24: Implement `OpportunityDetailPage` (networks, Buy/Sell exchange redirect cards, order book, VWAP depth table, net profit calculator)
**Description:** Build `/opportunities/:id` matching Print 2 (excluding V2 7-day history/backtest sections): summary header + 5 cards, `estimated: true` warning banner, `CompatibleNetworksCard` (`RECOMMENDED` badge), `ExchangeActionCards` (`Open {Exchange}` external links), `OrderBookPanel` (top 8 bids/asks), `DepthSpreadTable` (`$1k/$5k/$10k` VWAP + status), and `NetProfitCalculator` (USDT input + `100..25k` presets + full fee breakdown).
**Acceptance criteria:**
- [ ] Clicking any opportunity row opens `/opportunities/:id` with live detail data, direct exchange links (`target="_blank" rel="noopener noreferrer"`), order book, VWAP table, and interactive calculator.
- [ ] Calculator presets (`100`, `500`, `1k`, `5k`, `10k`, `25k`) recalculate viable/infeasible profit breakdown.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/web test -- --coverage`
- [ ] Build succeeds: `pnpm --filter @arb/web build typecheck lint`
- [ ] Manual check: Coverage in `apps/web/src/features/` ≥ 80%.
**Dependencies:** Task 23
**Files likely touched:**
- `apps/web/src/features/opportunity-detail/OpportunityDetailPage.tsx`
- `apps/web/src/features/opportunity-detail/components/CompatibleNetworksCard.tsx`
- `apps/web/src/features/opportunity-detail/components/ExchangeActionCards.tsx`
- `apps/web/src/features/opportunity-detail/components/OrderBookPanel.tsx`
- `apps/web/src/features/opportunity-detail/components/NetProfitCalculator.tsx`
**Estimated scope:** Medium (5 files)

### Checkpoint 7: After Tasks 21–24 (Web Dashboard)
- [ ] All frontend unit/component tests pass (coverage ≥ 80%)
- [ ] Full UI flow works locally against live backend + mock ingestion, in both `dark`/`light` and `pt-BR`/`en`

---

## Phase 8: Delivery & CI/CD (`SPEC-delivery-ci.md`)

### Task 25: Create production Dockerfiles, `infra/caddy/Caddyfile`, `infra/docker-compose.prod.yml` & `infra/docker-compose.e2e.yml`
**Description:** Create multi-stage Node 22 Alpine Dockerfiles (`api.Dockerfile`, `worker.Dockerfile`, `web.Dockerfile`), Caddyfile (automatic TLS, static SPA, `/v1/*` reverse proxy with `flush_interval -1` for SSE), `docker-compose.prod.yml` (env-configurable `mem_limit`, log rotation, healthchecks), and `docker-compose.e2e.yml` (`INGESTION_MODE=mock`).
**Acceptance criteria:**
- [ ] `docker compose -f infra/docker-compose.e2e.yml build` succeeds for all services.
- [ ] Caddy proxies `/v1/arbitrage/stream` with `flush_interval -1` (zero SSE buffering).
**Verification:**
- [ ] Tests pass: N/A (infra task)
- [ ] Build succeeds: `docker compose -f infra/docker-compose.e2e.yml config` and `docker compose -f infra/docker-compose.prod.yml config`
- [ ] Manual check: Start `docker-compose.e2e.yml` locally and verify `/v1/health` and SPA load.
**Dependencies:** Task 24
**Files likely touched:**
- `infra/docker/api.Dockerfile`
- `infra/docker/worker.Dockerfile`
- `infra/docker/web.Dockerfile`
- `infra/caddy/Caddyfile`
- `infra/docker-compose.prod.yml`
**Estimated scope:** Medium (5 files)

### Task 26: Implement Playwright E2E test suite (`e2e/`: auth/preferences, theme/i18n, matrix+SSE, filters, detail+calculator)
**Description:** Set up Playwright in `e2e/` and implement deterministic E2E tests against `docker-compose.e2e.yml` (`INGESTION_MODE=mock`) covering registration/login + reload persistence, theme + `pt-BR`/`en` toggle, 10×10 matrix route toggling + live SSE filtering, search/network/favorites filters, and opportunity detail + calculator + external exchange links.
**Acceptance criteria:**
- [ ] All Playwright specs pass against the containerized stack with zero fixed `waitForTimeout()` calls.
- [ ] Failed runs capture traces and screenshots for debugging.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/e2e test`
- [ ] Build succeeds: `pnpm --filter @arb/e2e typecheck`
- [ ] Manual check: Run twice consecutively to confirm zero flakiness.
**Dependencies:** Task 25
**Files likely touched:**
- `e2e/playwright.config.ts`
- `e2e/fixtures/auth.fixture.ts`
- `e2e/tests/auth-and-preferences.spec.ts`
- `e2e/tests/dashboard-matrix-sse.spec.ts`
- `e2e/tests/opportunity-detail.spec.ts`
**Estimated scope:** Medium (5 files)

### Task 27: Create `.github/workflows/main-e2e-deploy.yml` (E2E on merge to `main` → gated Hostinger VPS deploy with explicit `prisma migrate deploy`)
**Description:** Create `.github/workflows/main-e2e-deploy.yml` triggered on `push` to `main`: Job 1 (`e2e`) brings up `docker-compose.e2e.yml`, runs `prisma migrate deploy`, and executes Playwright E2E; Job 2 (`deploy`, `needs: e2e`) SSHs into the Hostinger VPS, pulls `main`, builds production images, runs explicit `prisma:migrate:deploy` one-off container, runs `up -d --remove-orphans`, and verifies `/v1/health`.
**Acceptance criteria:**
- [ ] `deploy` job strictly depends on `e2e` passing (`needs: e2e`).
- [ ] Deploy script runs `prisma migrate deploy` in a one-off container before `docker compose up -d`.
- [ ] Required GitHub Secrets (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_APP_DIR`) are documented.
**Verification:**
- [ ] Tests pass: `pnpm --filter @arb/e2e test`
- [ ] Build succeeds: YAML syntax & actionlint/schema validation on `.github/workflows/main-e2e-deploy.yml`
- [ ] Manual check: Dry-run review of SSH deploy steps and healthcheck curl.
**Dependencies:** Task 26
**Files likely touched:**
- `.github/workflows/main-e2e-deploy.yml`
- `infra/docker-compose.e2e.yml`
- `README.md`
**Estimated scope:** Small (3 files)

### Checkpoint 8: After Tasks 25–27 (V1 Release Ready)
- [ ] Full containerized Playwright E2E suite passes 100%
- [ ] `.github/workflows/main-e2e-deploy.yml` & Hostinger VPS production compose verified
- [ ] All V1 Success Criteria across all 8 specs satisfied
