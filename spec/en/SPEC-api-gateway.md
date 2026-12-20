# Spec: API Gateway (NestJS + Fastify REST & SSE) — V1

Module ID: `api-gateway`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-identity.md](./SPEC-identity.md), [SPEC-arbitrage-engine.md](./SPEC-arbitrage-engine.md)

## Objective

Expose the HTTP and real-time streaming (**SSE**) API in **NestJS + Fastify** (`apps/api`) to power the Spot × Spot dashboard, the opportunity detail page, the net profit calculator, and health monitoring for the 10 exchanges.

## Tech Stack

- **Framework:** NestJS 11 + `@nestjs/platform-fastify`
- **Streaming:** Server-Sent Events (`@Sse()` / Fastify raw stream with `X-Accel-Buffering: no`)
- **Cache / PubSub:** Redis 7 (`ioredis`)
- **Database:** PostgreSQL 16 (Prisma `@arb/database`)
- **Security & Protection:** JWT Guard (`identity`), `@nestjs/throttler`, Zod validation
- **Tests:** Vitest 2.x + Fastify `app.inject()`

## Commands

```bash
# Run API in development
pnpm --filter @arb/api dev

# Build, typecheck, lint, and tests
pnpm --filter @arb/api build typecheck lint test
```

## Project Structure

```text
apps/api/src/modules/arbitrage/
├── domain/
│   ├── ports/
│   │   ├── opportunity-cache.port.ts
│   │   ├── orderbook-service.port.ts
│   │   └── exchange-health.port.ts
│   └── services/
│       ├── opportunity-filter.service.ts
│       └── exchange-url-builder.service.ts  # Generates direct trade links for each of the 10 exchanges
├── application/
│   ├── list-opportunities.use-case.ts
│   ├── get-opportunity-detail.use-case.ts
│   ├── simulate-profit.use-case.ts
│   └── get-orderbook.use-case.ts
├── infra/
│   ├── http/
│   │   ├── arbitrage.controller.ts          # REST + SSE
│   │   ├── book.controller.ts
│   │   ├── calculator.controller.ts
│   │   └── health.controller.ts
│   └── redis/
│       └── redis-opportunity.adapter.ts
└── tests/
    └── arbitrage.integration.spec.ts
```

## HTTP & SSE Endpoints (`/v1`)

All endpoints below require valid JWT authentication (except `/v1/health`), protected by `@nestjs/throttler` (60 req/min per user on REST routes; SSE is exempt from per-event throttling and capped at 5 concurrent connections per user).

| Method | Route | Type | Description |
|---|---|---|---|
| `GET` | `/v1/health` | JSON (public) | Liveness/readiness (Postgres + Redis) for Docker/CI |
| `GET` | `/v1/arbitrage` | JSON | Lists filtered opportunities (`disabledRoutes`, `search`, `spreadMin`, `volumeMin`, `networkMatch`, `onlyFavorites`, `sortBy`, `sortDir`) + KPIs (`totalOpportunities`, `netProfitableCount`, `bestSpread`, `totalLiquidityUsd`, `activeRoutes`, `totalRoutes: 90`) |
| `GET` | `/v1/arbitrage/stream` | SSE | Emits initial snapshot + real-time updates from `arb:opportunities` + heartbeat every 15s (`X-Accel-Buffering: no`) |
| `GET` | `/v1/arbitrage/:id` | JSON | Opportunity detail with guaranteed on-demand `depth`, compatible networks, detailed fees, and direct URLs (`buyExchangeUrl`, `sellExchangeUrl`) |
| `GET` | `/v1/book` | JSON | Order book (`?pair=ENS-USDT&exchange=okx`): `bids`, `asks`, `availableBuy`, `availableSell` (4 min cache) |
| `POST` | `/v1/calculator/simulate` | JSON | Simulates investment (`{ opportunityId, investmentUsd }`) returning `buyQty`, `buyFeeUsd`, `sellTotalUsd`, `sellFeeUsd`, `withdrawFeeUsd`, `grossProfitUsd`, `netProfitUsd`, `netProfitPct`, `executable` |
| `GET` | `/v1/health/exchanges` | JSON | Health status of the 10 exchanges (`healthy`, `degraded`, `down`, `activeSource`, `stalenessSeconds`, `latencyP50Ms`, `latencyP95Ms`) |
| `GET` | `/v1/fx/usdt-brl` | JSON | Current `USDT/BRL` rate + timestamp |

## Direct Links for the 10 Exchanges (`exchange-url-builder.service.ts`)

Every opportunity in the detail view and table includes direct URLs to the right Spot pair on each of the 10 exchanges (e.g., Binance `.../trade/ENS_USDT`, OKX `.../trade-spot/ens-usdt`, Bybit `.../trade/spot/ENS/USDT`, Gate.io `.../trade/ENS_USDT`, Coinbase `.../advanced-trade/spot/ENS-USDT`, Bitget `.../spot/ENSUSDT`, Kraken `.../app/trade/ens-usdt`, KuCoin `.../trade/ENS-USDT`, MEXC `.../exchange/ENS_USDT`, Crypto.com `.../exchange/trade/ENS_USDT`).

## Code Style

- Standardized HTTP responses validated with Zod DTOs.
- SSE streams must clean up Redis subscriptions immediately on the connection `close` event (`req.raw.on('close', ...)`) to avoid memory leaks.

## Testing Strategy

- **Unit tests (Vitest):** combined filters, sorting, calculator simulation, and URL generation for the 10 exchanges.
- **Integration tests:** Fastify `app.inject()` tests with real Redis/Postgres (`docker-compose.dev.yml`), including opening the SSE `/v1/arbitrage/stream` and receiving the initial event.
- **Minimum coverage:** ≥ 85%.

## Boundaries

- **Always:**
  - Include `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no` on SSE responses.
  - Ensure `GET /v1/arbitrage/:id` returns a clean `404` if the ID no longer exists in cache.
- **Ask first:**
  - Change throttling limits or maximum concurrent SSE connections.
- **Never:**
  - Query private exchange APIs directly from `api-gateway` (all data collection goes through `ingestion`, `metadata`, or `arbitrage-engine` cache).

## Success Criteria

- [ ] `GET /v1/arbitrage` correctly applies all filters (matrix, search, spreadMin, volumeMin, common network, favorites) and calculates the 5 KPIs.
- [ ] `GET /v1/arbitrage/stream` delivers real-time SSE events and releases resources on disconnect.
- [ ] `GET /v1/arbitrage/:id` returns `depth`, networks, fees, and correct URLs for all 10 exchanges.
- [ ] `POST /v1/calculator/simulate` computes a breakdown identical to the domain layer for any USDT amount.
- [ ] Coverage ≥ 85%.

## Out of Scope (Deferred)

- GraphQL and client-server WebSockets (V2).
- 7d history/backtest endpoints and public API Keys for third parties (V2).

## Open Questions

- No blocking open questions.
