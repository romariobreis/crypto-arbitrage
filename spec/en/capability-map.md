# Capability Map: Spot × Spot Crypto Arbitrage Platform

Status: approved
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)

| Module ID | Responsibility | Depends on | Spec |
|---|---|---|---|
| `foundation` | Monorepo (`pnpm` + Turborepo), shared domain contracts/types, Docker Compose (Postgres, Redis), lint/typecheck | — | [SPEC-foundation.md](./SPEC-foundation.md) |
| `identity` | Users, JWT + Google OAuth2 authentication, refresh tokens, preferences (theme, locale, saved routes, favorites) | `foundation` | [SPEC-identity.md](./SPEC-identity.md) |
| `market-ingestion` | Direct WebSocket connectors for the 10 exchanges, staleness tracking, automatic failover via CCXT REST, tick publishing to Redis | `foundation` | [SPEC-market-ingestion.md](./SPEC-market-ingestion.md) |
| `exchange-metadata` | Periodic sync of compatible networks, deposit/withdrawal status, real fees (read-only keys + CCXT + conservative fallback), and USDT/BRL FX rate | `foundation` | [SPEC-exchange-metadata.md](./SPEC-exchange-metadata.md) |
| `arbitrage-engine` | Consumes ticks + metadata, calculates gross/net Spot × Spot spreads, fetches order book + VWAP by tier ($1k/$5k/$10k), publishes opportunities to Redis | `market-ingestion`, `exchange-metadata` | [SPEC-arbitrage-engine.md](./SPEC-arbitrage-engine.md) |
| `api-gateway` | NestJS + Fastify API (REST + SSE): opportunities listing/detail, order book, net profit calculator, exchange health/staleness, Prisma/Postgres persistence | `identity`, `arbitrage-engine` | [SPEC-api-gateway.md](./SPEC-api-gateway.md) |
| `web-dashboard` | React + Vite SPA: Login (JWT/Google), interactive 10×10 matrix, live opportunities table + filters, detail page (networks, buy/sell cards with links, order book, VWAP, calculator), light/dark theme, i18n (PT-BR/EN) | `api-gateway` | [SPEC-web-dashboard.md](./SPEC-web-dashboard.md) |
| `delivery-ci` | E2E test suite (Playwright), GitHub Actions workflow (automated E2E on merge to `main`), production Docker Compose + Nginx/Caddy for Hostinger VPS | `web-dashboard` | [SPEC-delivery-ci.md](./SPEC-delivery-ci.md) |

## Build Order

`foundation` → (`identity`, `market-ingestion`, `exchange-metadata`) → `arbitrage-engine` → `api-gateway` → `web-dashboard` → `delivery-ci`
