# Implementation Plan: Spot × Spot Crypto Arbitrage Platform (V1)

**Source Specs:**
- [capability-map.md](../../spec/en/capability-map.md)
- [SPEC-foundation.md](../../spec/en/SPEC-foundation.md)
- [SPEC-identity.md](../../spec/en/SPEC-identity.md)
- [SPEC-market-ingestion.md](../../spec/en/SPEC-market-ingestion.md)
- [SPEC-exchange-metadata.md](../../spec/en/SPEC-exchange-metadata.md)
- [SPEC-arbitrage-engine.md](../../spec/en/SPEC-arbitrage-engine.md)
- [SPEC-api-gateway.md](../../spec/en/SPEC-api-gateway.md)
- [SPEC-web-dashboard.md](../../spec/en/SPEC-web-dashboard.md)
- [SPEC-delivery-ci.md](../../spec/en/SPEC-delivery-ci.md)

## Overview

Build V1 of the distributed **Spot × Spot** crypto arbitrage web platform for 10 exchanges (`binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`), delivering ultra-low latency via direct WebSockets + automatic CCXT/REST failover, accurate net profit using real fees via *read-only* keys, active network intersection, and VWAP order book depth calculation (`$1k`, `$5k`, `$10k`). The React + Vite frontend provides an interactive 10×10 matrix, live SSE table, detail page with calculator and direct links for manual execution on the exchanges, JWT + Google OAuth2 authentication, light/dark theme, and i18n (`pt-BR` / `en`), with mandatory Playwright E2E on merge to `main` before deploying via Docker Compose on the Hostinger VPS.

## Architecture Decisions

- **TypeScript Monorepo (`pnpm` + Turborepo):** 4 backend apps (`api`, `ingestion`, `metadata`, `arbitrage-engine`), 1 frontend app (`web`), and 4 shared packages (`@arb/domain`, `@arb/contracts`, `@arb/config`, `@arb/database`).
- **Event-Driven + Hexagonal:** asynchronous communication via **Redis 7** (Pub/Sub + cache Hashes) and relational persistence in **PostgreSQL 16 + Prisma 6**; `domain/` and `application/` layers isolated from infrastructure via ports and adapters.
- **3-Layer Hybrid Collection:** `ws_direct` (primary `< 200ms`) → `ccxt_rest_fallback` (after >15s stale) → `direct_rest_fallback` / `down` (after >30s).
- **Read-Only Metadata + Conservative Fallback:** CCXT `fetchCurrencies()` / `fetchTradingFees()` every 5 min using server-side *read-only* keys, preserving the last valid snapshot for up to 60 min before flagging `estimated: true`.
- **Explicit Production Migrations:** `prisma migrate deploy` executed in a *one-off* container before `docker compose up -d` in the Hostinger VPS pipeline.

## Dependency Graph

```text
                        ┌──────────────────────┐
                        │  Phase 1: Foundation │
                        │     (Tasks 1–4)      │
                        └──────────┬───────────┘
                                   │
           ┌───────────────────────┼───────────────────────┐
           ▼                       ▼                       ▼
┌─────────────────────┐ ┌─────────────────────┐ ┌─────────────────────┐
│  Phase 2: Identity  │ │ Phase 3: Ingestion  │ │  Phase 4: Metadata  │
│     (Tasks 5–8)     │ │    (Tasks 9–12)     │ │    (Tasks 13–14)    │
└──────────┬──────────┘ └──────────┬──────────┘ └──────────┬──────────┘
           │                       │                       │
           │                       └───────────┬───────────┘
           │                                   ▼
           │                        ┌─────────────────────┐
           │                        │  Phase 5: Engine    │
           │                        │    (Tasks 15–17)    │
           │                        └──────────┬──────────┘
           │                                   │
           └───────────────────┬───────────────┘
                               ▼
                    ┌─────────────────────┐
                    │ Phase 6: API Gateway│
                    │    (Tasks 18–20)    │
                    └──────────┬──────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │Phase 7: Web Dashboard│
                    │    (Tasks 21–24)    │
                    └──────────┬──────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │ Phase 8: Delivery CI│
                    │    (Tasks 25–27)    │
                    └─────────────────────┘
```

## Task List

Full acceptance criteria, verification commands, dependencies, and file scopes are tracked in [todo.md](./todo.md).

### Phase 1: Foundation (`SPEC-foundation.md`)
- [ ] Task 1: Bootstrap monorepo workspace, TypeScript strict config, ESLint/Prettier & `.env.example`
- [ ] Task 2: Create `@arb/domain` and `@arb/config` packages with unit tests (≥90% coverage)
- [ ] Task 3: Create `@arb/contracts` package (Redis keys/channels + Zod event schemas + unit tests ≥90%)
- [ ] Task 4: Create `infra/docker-compose.dev.yml`, `@arb/database` base Prisma setup & PR CI workflow
- [ ] **Checkpoint 1:** Foundation builds, lints, typechecks, tests pass (≥90%), Postgres+Redis healthy

### Phase 2: Identity (`SPEC-identity.md`)
- [ ] Task 5: Add `User`, `RefreshToken`, `UserPreference` Prisma models & NestJS+Fastify API bootstrap (`/v1/health`)
- [ ] Task 6: Implement email/password auth (Argon2id, JWT 15m, `HttpOnly` refresh token rotation & reuse detection)
- [ ] Task 7: Implement Google OAuth2 login flow (`/v1/auth/google`, `/callback`), `/v1/auth/me` & `/v1/auth/logout`
- [ ] Task 8: Implement user preferences endpoints (`GET/PATCH /v1/users/me/preferences`)
- [ ] **Checkpoint 2:** Identity unit + Postgres integration tests pass (≥85%)

### Phase 3: Market Ingestion (`SPEC-market-ingestion.md`)
- [ ] Task 9: Scaffold `apps/ingestion` Hexagonal core (`PairNormalizer`, `FailoverStateMachine`, `RedisTickPublisher`, `mock` feed)
- [ ] Task 10: Implement direct WS connectors batch 1 (Binance, OKX, Bybit, Gate.io, Coinbase) + fixture tests
- [ ] Task 11: Implement direct WS connectors batch 2 (Bitget, Kraken, KuCoin, MEXC, Crypto.com) + fixture tests
- [ ] Task 12: Implement CCXT REST failover, direct REST fallback, 60s volume refresh & `arb:health:{exchange}` reporter
- [ ] **Checkpoint 3:** 10 WS fixtures + failover state machine + Redis mock feed integration pass (≥85%)

### Phase 4: Exchange Metadata (`SPEC-exchange-metadata.md`)
- [ ] Task 13: Add `ExchangeCoinMetadata` Prisma model & `apps/metadata` Hexagonal core (`NetworkNormalizer`, fallback table, Redis+Postgres repo)
- [ ] Task 14: Implement CCXT read-only metadata sync (5m cycle, 4 concurrent, 60m preservation) & USDT/BRL FX sync
- [ ] **Checkpoint 4:** Network normalization, fallback & Postgres/Redis sync pass (≥85%)

### Phase 5: Arbitrage Engine (`SPEC-arbitrage-engine.md`)
- [ ] Task 15: Implement pure Spot × Spot spread, network intersection & net profit calculators (TDD, ≥90% coverage)
- [ ] Task 16: Implement VWAP depth calculator (`$1k/$5k/$10k`, `bookExhausted`) & cached CCXT order book adapter (4m cache + singleflight)
- [ ] Task 17: Wire `apps/arbitrage-engine` Redis subscriber (150–200ms debounce), publisher & optional `OpportunitySnapshot` persistence
- [ ] **Checkpoint 5:** Engine TDD suite + Redis pub/sub pipeline verified (≥90% domain/app coverage)

### Phase 6: API Gateway (`SPEC-api-gateway.md`)
- [ ] Task 18: Implement `GET /v1/arbitrage` (filters + 5 KPIs), `GET /v1/arbitrage/:id` (on-demand depth) & 10-exchange URL builder
- [ ] Task 19: Implement `GET /v1/arbitrage/stream` (SSE live updates, initial snapshot, 15s heartbeat, `X-Accel-Buffering: no`)
- [ ] Task 20: Implement `GET /v1/book`, `POST /v1/calculator/simulate`, `GET /v1/health/exchanges` & `GET /v1/fx/usdt-brl`
- [ ] **Checkpoint 6:** Fastify REST & SSE integration tests pass (≥85%)

### Phase 7: Web Dashboard (`SPEC-web-dashboard.md`)
- [ ] Task 21: Bootstrap `apps/web` (React 19, Vite, Tailwind, TanStack Query, i18n `pt-BR`/`en`, Theme dark/light, API client) & Login/Register pages
- [ ] Task 22: Implement `AppShell` (top bar, exchange health popover), `KpiSummaryRow` & interactive `RouteMatrix10x10`
- [ ] Task 23: Implement `OpportunityFiltersBar`, `OpportunitiesTable` & `useArbitrageStream` SSE hook
- [ ] Task 24: Implement `OpportunityDetailPage` (networks, Buy/Sell exchange redirect cards, order book, VWAP depth table, net profit calculator)
- [ ] **Checkpoint 7:** Web component tests (≥80%), production build, light/dark & `pt-BR`/`en` verified

### Phase 8: Delivery & CI/CD (`SPEC-delivery-ci.md`)
- [ ] Task 25: Create production Dockerfiles, `infra/caddy/Caddyfile`, `infra/docker-compose.prod.yml` & `infra/docker-compose.e2e.yml`
- [ ] Task 26: Implement Playwright E2E test suite (`e2e/`: auth/preferences, theme/i18n, matrix+SSE, filters, detail+calculator)
- [ ] Task 27: Create `.github/workflows/main-e2e-deploy.yml` (E2E on merge to `main` → gated Hostinger VPS deploy with explicit `prisma migrate deploy`)
- [ ] **Checkpoint 8 (V1 Release Ready):** Full containerized E2E passes; CI/CD & prod compose verified

## Parallelization Opportunities

- **Wave 1 (after Checkpoint 1):** **Phase 2 (`identity`)**, **Phase 3 (`market-ingestion`)**, and **Phase 4 (`exchange-metadata`)** have no dependencies on each other and can be developed in parallel. *(Note: changes to `packages/database/prisma/schema.prisma` between Task 5 and Task 13 must be applied sequentially).*
- **Sequential Critical Path:** `foundation` → (`market-ingestion` + `exchange-metadata`) → `arbitrage-engine` → `api-gateway` → `web-dashboard` → `delivery-ci`.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| WebSocket drop or payload change on the 10 exchanges | High | Automatic 3-layer failover (`ws_direct` → `ccxt_rest_fallback` → `direct_rest_fallback`) + unit tests with recorded fixtures from the 10 exchanges |
| False spreads from colliding tickers across exchanges | High | Outlier filter (`grossSpreadPct > 50%`), mandatory active network intersection, and `bookExhausted` flag on VWAP depth |
| Rate limits from querying order books too frequently | Med | Redis book cache (4 min) + depth cache (20s) with *singleflight* + enrichment of only the top-N (`5`) on the listing |
| Failure or absence of *read-only* exchange keys | Med | Preservation of last valid snapshot for 60 min + conservative fallback flagged in the UI (`estimated: true`) |
| RAM exhaustion on Hostinger VPS | Med | Single Redis instance for Pub/Sub+Cache (no Kafka/RabbitMQ), static SPA via Caddy, and `mem_limit` configurable via `.env` |
| Flakiness in GitHub Actions E2E tests | Med | Deterministic `INGESTION_MODE=mock` in `docker-compose.e2e.yml` + Playwright auto-retrying assertions (no `waitForTimeout`) |
