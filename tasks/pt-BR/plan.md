# Implementation Plan: Spot × Spot Crypto Arbitrage Platform (V1)

**Source Specs:**
- [capability-map.md](../../spec/pt-BR/capability-map.md)
- [SPEC-foundation.md](../../spec/pt-BR/SPEC-foundation.md)
- [SPEC-identity.md](../../spec/pt-BR/SPEC-identity.md)
- [SPEC-market-ingestion.md](../../spec/pt-BR/SPEC-market-ingestion.md)
- [SPEC-exchange-metadata.md](../../spec/pt-BR/SPEC-exchange-metadata.md)
- [SPEC-arbitrage-engine.md](../../spec/pt-BR/SPEC-arbitrage-engine.md)
- [SPEC-api-gateway.md](../../spec/pt-BR/SPEC-api-gateway.md)
- [SPEC-web-dashboard.md](../../spec/pt-BR/SPEC-web-dashboard.md)
- [SPEC-delivery-ci.md](../../spec/pt-BR/SPEC-delivery-ci.md)

## Overview

Construir a V1 da plataforma web distribuída de arbitragem **Spot × Spot** para 10 exchanges (`binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`), oferecendo latência ultrabaixa via WebSockets diretos + failover automático CCXT/REST, precisão no lucro líquido com taxas reais via chaves *read-only*, interseção de redes ativas e cálculo VWAP por profundidade do order book (`$1k`, `$5k`, `$10k`). O frontend React + Vite entrega matriz interativa 10×10, tabela ao vivo via SSE, página de detalhe com calculadora e links diretos para execução manual nas exchanges, autenticação JWT + Google OAuth2, tema claro/escuro e i18n (`pt-BR` / `en`), com E2E Playwright obrigatório no merge para `main` antes do deploy via Docker Compose na VPS da Hostinger.

## Architecture Decisions

- **Monorepo TypeScript (`pnpm` + Turborepo):** 4 apps backend (`api`, `ingestion`, `metadata`, `arbitrage-engine`), 1 app frontend (`web`) e 4 pacotes compartilhados (`@arb/domain`, `@arb/contracts`, `@arb/config`, `@arb/database`).
- **Event-Driven + Hexagonal:** comunicação assíncrona via **Redis 7** (Pub/Sub + Hashes de cache) e persistência relacional no **PostgreSQL 16 + Prisma 6**; camadas `domain/` e `application/` isoladas de infraestrutura via portas e adaptadores.
- **Coleta Híbrida em 3 Camadas:** `ws_direct` (primária `< 200ms`) → `ccxt_rest_fallback` (após >15s stale) → `direct_rest_fallback` / `down` (após >30s).
- **Metadados Read-Only + Fallback Conservador:** CCXT `fetchCurrencies()` / `fetchTradingFees()` a cada 5 min com chaves *read-only* no servidor, preservando snapshot válido por até 60 min antes de marcar `estimated: true`.
- **Migrations Explícitas em Produção:** `prisma migrate deploy` executado em container *one-off* antes de `docker compose up -d` no pipeline da VPS Hostinger.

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

- **Wave 1 (após Checkpoint 1):** **Phase 2 (`identity`)**, **Phase 3 (`market-ingestion`)** e **Phase 4 (`exchange-metadata`)** não têm dependências entre si e podem ser desenvolvidas em paralelo. *(Atenção: alterações em `packages/database/prisma/schema.prisma` entre Task 5 e Task 13 devem ser aplicadas sequencialmente).*
- **Sequential Critical Path:** `foundation` → (`market-ingestion` + `exchange-metadata`) → `arbitrage-engine` → `api-gateway` → `web-dashboard` → `delivery-ci`.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Queda de WebSocket ou mudança de payload nas 10 exchanges | High | Failover automático em 3 camadas (`ws_direct` → `ccxt_rest_fallback` → `direct_rest_fallback`) + testes unitários com fixtures gravadas das 10 exchanges |
| Spreads falsos por tickers colidentes entre exchanges | High | Filtro de outlier (`grossSpreadPct > 50%`), interseção obrigatória de redes ativas e flag `bookExhausted` na profundidade VWAP |
| Rate limit ao consultar order books em excesso | Med | Cache Redis de book (4 min) + cache de depth (20s) com *singleflight* + enriquecimento apenas do top-N (`5`) na listagem |
| Falha ou ausência de chaves *read-only* nas exchanges | Med | Preservação do último snapshot válido por 60 min + fallback conservador sinalizado na UI (`estimated: true`) |
| Estouro de memória RAM na VPS Hostinger | Med | Redis único para Pub/Sub+Cache (sem Kafka/RabbitMQ), SPA estática via Caddy e `mem_limit` configurável via `.env` |
| Flakiness nos testes E2E do GitHub Actions | Med | `INGESTION_MODE=mock` determinístico no `docker-compose.e2e.yml` + assertions auto-retry do Playwright (sem `waitForTimeout`) |
