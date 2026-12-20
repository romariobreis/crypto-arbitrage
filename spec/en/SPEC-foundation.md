# Spec: Foundation (Monorepo, Shared Contracts & Local Infra) — V1

Module ID: `foundation`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)

## Objective

Establish the technical foundation of the TypeScript monorepo to support the distributed **Event-Driven + Hexagonal** architecture of the Spot × Spot arbitrage platform (10 exchanges). This module delivers:

1. **Monorepo workspace** (`pnpm` + Turborepo) with orchestrated build, lint, typecheck, and tests.
2. **Shared contract and domain packages** (`@arb/domain`, `@arb/contracts`, `@arb/config`, `@arb/database`) defining typed boundaries across the 4 services (`ingestion`, `metadata`, `arbitrage-engine`, `api`) and the frontend (`web`).
3. **Reproducible local infrastructure** via Docker Compose (PostgreSQL 16 + Redis 7) with healthchecks and an environment bootstrap file (`.env.example`).
4. **CI skeleton** (GitHub Actions) validating lint, typecheck, and unit tests on Pull Requests.

**Why:** Ensures all subsequent modules (`identity`, `market-ingestion`, `exchange-metadata`, `arbitrage-engine`, `api-gateway`, `web-dashboard`) share the same domain types, Redis keys/channels, environment variable validation, and code conventions from the first commit, without accidental coupling.

## Assumptions

- Node.js **22 LTS** and `pnpm` **9+** as the package manager.
- **PostgreSQL 16** (with Prisma ORM) and **Redis 7** (Streams + Pub/Sub + Cache) as base infrastructure.
- **Vitest** as the standard runner for unit and integration tests across TypeScript packages.
- **Zod** for runtime validation of event contracts and environment variables.
- The canonical names of the 10 exchanges are fixed in a shared enum: `binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`.

## Tech Stack

- **Runtime:** Node.js 22 LTS, TypeScript 5.6+ (`strict: true`, `noUncheckedIndexedAccess: true`)
- **Monorepo:** `pnpm` workspaces + Turborepo
- **Validation & Contracts:** Zod 3.x
- **ORM / Database:** Prisma 6.x + PostgreSQL 16
- **Broker / Cache:** Redis 7 (`ioredis` client)
- **Quality:** ESLint 9 (flat config) + Prettier + `tsc --noEmit`
- **Testing:** Vitest 2.x

## Commands

```bash
# Install monorepo dependencies
pnpm install --frozen-lockfile

# Start local infrastructure (Postgres + Redis)
docker compose -f infra/docker-compose.dev.yml up -d

# Generate Prisma Client and apply migrations
pnpm --filter @arb/database prisma:generate
pnpm --filter @arb/database prisma:migrate:dev

# Build all packages and apps
pnpm turbo run build

# Type checking (strict)
pnpm turbo run typecheck

# Lint and formatting
pnpm turbo run lint
pnpm format:check

# Unit and contract tests with coverage
pnpm turbo run test -- --coverage
```

## Project Structure

```text
crypto-arbitrage/
├── apps/
│   ├── api/                 # NestJS + Fastify (api-gateway + identity)
│   ├── ingestion/           # Direct WebSockets + CCXT failover service
│   ├── metadata/            # Networks, read-only fees, and USDT/BRL worker
│   ├── arbitrage-engine/    # Spot × Spot + VWAP depth engine
│   └── web/                 # React + Vite frontend
├── packages/
│   ├── domain/              # Pure entities, enums (ExchangeId), pure calculations (spread/VWAP)
│   ├── contracts/           # Zod schemas for Redis events, channels/streams, shared DTOs
│   ├── config/              # Typed loading and validation of environment variables
│   └── database/            # Prisma schema, migrations, and shared PrismaService/Client
├── infra/
│   ├── docker-compose.dev.yml   # Postgres 16 + Redis 7 for development/testing
│   └── docker-compose.prod.yml  # Reserved for delivery-ci module
├── e2e/                     # Reserved for delivery-ci module (Playwright)
├── docs/{en,pt-BR}/intent/  # Confirmed statement of intent
├── spec/{en,pt-BR}/         # Capability Map and per-module specifications
├── tasks/{en,pt-BR}/        # Implementation plan and task checklist
├── .github/workflows/       # CI (PR checks + future E2E on merge to main)
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

## Shared Contracts (Boundaries provided by `foundation`)

1. **`@arb/domain`**:
   - `EXCHANGE_IDS`: `['binance', 'okx', 'bybit', 'gateio', 'coinbase', 'bitget', 'kraken', 'kucoin', 'mexc', 'cryptocom'] as const`
   - `NormalizedPair`: canonical `BASE-QUOTE` format (e.g., `BTC-USDT`, `ETH-USDT`).
   - Base Hexagonal port interfaces (`Clock`, `Logger`, `EventBus`).
2. **`@arb/contracts`**:
   - Named Redis channels/streams as constants:
     - `REDIS_CHANNELS.TICK_UPDATES` (`arb:ticks`)
     - `REDIS_CHANNELS.OPPORTUNITY_UPDATES` (`arb:opportunities`)
     - `REDIS_KEYS.TICK_HASH(exchange)` (`arb:cache:ticks:{exchange}`)
     - `REDIS_KEYS.METADATA_HASH(exchange)` (`arb:cache:metadata:{exchange}`)
     - `REDIS_KEYS.ORDERBOOK(exchange, pair)` (`arb:cache:book:{exchange}:{pair}`)
     - `REDIS_KEYS.EXCHANGE_HEALTH(exchange)` (`arb:health:{exchange}`)
   - Validatable Zod schemas for `NormalizedTickEvent`, `ExchangeMetadataSnapshot`, `OpportunityEvent`, `DepthBandResult`.
3. **`@arb/config`**:
   - `loadEnv(schema)` helper that fails fast on boot with a clear message if any required variable is missing or invalid.
4. **`@arb/database`**:
   - Base Prisma configuration pointing to `DATABASE_URL` (PostgreSQL 16), initially with a minimal valid schema (`healthcheck` / ready to receive models from `identity`, `exchange-metadata`, and snapshots).

## Code Style

- **Hexagonal Architecture:** `domain/` folders must not import anything from `infra/`, NestJS, Prisma, CCXT, or `ioredis` (enforced by lint/boundaries).
- **Naming:** `kebab-case` for files and directories, `PascalCase` for types/classes, `camelCase` for functions/variables, `SCREAMING_SNAKE_CASE` for configuration/channel constants.
- **Immutability and edge validation:** every external payload (Redis, HTTP, WS) is validated via Zod before entering the domain.

```ts
// packages/contracts/src/events/tick.event.ts
import { z } from 'zod';
import { EXCHANGE_IDS } from '@arb/domain';

export const NormalizedTickEventSchema = z.object({
  exchange: z.enum(EXCHANGE_IDS),
  pair: z.string().regex(/^[A-Z0-9]+-[A-Z0-9]+$/),
  bid: z.number().positive(),
  ask: z.number().positive(),
  bidQty: z.number().nonnegative(),
  askQty: z.number().nonnegative(),
  volume24hUsd: z.number().nonnegative().nullable(),
  source: z.enum(['ws_direct', 'ccxt_rest_fallback', 'direct_rest_fallback']),
  timestampMs: z.number().int().positive(),
});

export type NormalizedTickEvent = z.infer<typeof NormalizedTickEventSchema>;
```

## Testing Strategy

- **Framework:** Vitest configured per workspace in Turborepo.
- **Location:** co-located unit tests (`*.spec.ts`) for domain/contracts; infrastructure integration tests in `tests/integration/*.integration.spec.ts`.
- **Minimum coverage for `foundation`:** ≥ 90% in `@arb/domain`, `@arb/contracts`, and `@arb/config`.
- **What to test:** positive and negative validation of all Zod schemas, pair normalization, *fail-fast* environment variable loading, real connectivity to PostgreSQL and Redis via `docker-compose.dev.yml`.

## Boundaries

- **Always:**
  - Run `pnpm turbo run typecheck lint test` before completing any task.
  - Validate external inputs with Zod at service boundaries.
  - Keep `packages/domain` 100% free of infrastructure/I/O dependencies.
  - Update `.env.example` whenever a new environment variable is introduced.
- **Ask first:**
  - Modify the Prisma schema or add destructive migrations.
  - Add new external dependencies to the monorepo.
  - Change CI/CD workflows or Docker Compose ports/services.
- **Never:**
  - Commit `.env` files, exchange API keys, or OAuth/JWT secrets.
  - Disable TypeScript rules (`@ts-ignore`, unjustified `any`) or skip tests to turn CI green.
  - Couple a service directly to another service's database or internals outside the contracts in `@arb/contracts` and `@arb/database`.

## Success Criteria

- [ ] `pnpm install` and `pnpm turbo run build typecheck lint test` exit with code `0` in a clean environment.
- [ ] `docker compose -f infra/docker-compose.dev.yml up -d` starts PostgreSQL 16 and Redis 7 with `healthy` healthchecks.
- [ ] `@arb/database` generates the Prisma Client and runs an initial migration without errors against local Postgres.
- [ ] `@arb/contracts` correctly validates and rejects `NormalizedTickEvent`, `ExchangeMetadataSnapshot`, and `OpportunityEvent` payloads in unit tests (coverage ≥ 90%).
- [ ] `@arb/config` fails with an explicit message when required variables are missing.
- [ ] CI workflow at `.github/workflows/ci.yml` exists and defines `lint`, `typecheck`, and `test` jobs for PRs.

## Out of Scope (Deferred)

- **Users/auth/preferences schema:** belongs to the `identity` module.
- **WebSocket and CCXT connectors for the 10 exchanges:** belong to `market-ingestion` and `exchange-metadata`.
- **Opportunity calculation, VWAP, and SSE:** belong to `arbitrage-engine` and `api-gateway`.
- **Production Docker Compose, Nginx/Caddy, and Playwright E2E:** belong to `delivery-ci`.

## Resolved Decisions

1. **Hostinger VPS specs:** Not yet defined — container memory/CPU limits will be configurable via `.env` and calibrated in the `delivery-ci` module.
2. **Prisma migrations in production:** Run as an explicit step in the deploy pipeline via a *one-off* container (`docker compose run --rm api pnpm --filter @arb/database prisma:migrate:deploy`) before `docker compose up -d`.
