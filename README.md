# Crypto Arbitrage Monitor

Real-time spot crypto arbitrage monitor across major exchanges, built as a pnpm monorepo with NestJS, React, PostgreSQL (Prisma), Redis, and Caddy.

## Architecture

- **Apps**:
  - `apps/api`: NestJS + Fastify REST & SSE API (`:3000`)
  - `apps/web`: React + Vite SPA served via Caddy (`:80` / `:443`)
  - `apps/ingestion`: Exchange WebSocket / REST market tick ingestion worker (`live` or `mock`)
  - `apps/metadata`: Exchange fee/network metadata & USD/BRL FX sync worker
  - `apps/arbitrage-engine`: Opportunity evaluator & optional VWAP orderbook depth enrichment worker
- **Packages**: `@arb/domain`, `@arb/config`, `@arb/contracts`, `@arb/database`
- **E2E**: `@arb/e2e` (Playwright)

## Local Development

1. Copy environment variables and install dependencies:
   ```bash
   cp .env.example .env
   pnpm install
   ```
2. Start local Postgres and Redis:
   ```bash
   docker compose -f infra/docker-compose.dev.yml up -d
   ```
3. Run database migrations and start all services:
   ```bash
   pnpm --filter @arb/database prisma:migrate:deploy
   pnpm dev:all    # or `pnpm dev:mock` for deterministic mock market feeds
   ```

## E2E Testing (Docker Compose)

Run the full containerized stack with deterministic mock ingestion (`INGESTION_MODE=mock`, `DEPTH_ENABLED=false`) exposed on `http://localhost:8080`:

```bash
docker compose -f infra/docker-compose.e2e.yml up -d --build
docker compose -f infra/docker-compose.e2e.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy
pnpm --filter @arb/e2e test
docker compose -f infra/docker-compose.e2e.yml down -v
```

## Production Deployment

1. Configure `.env` on the target host with strong `JWT_SECRET`, `JWT_REFRESH_SECRET`, `POSTGRES_PASSWORD`, `APP_DOMAIN`, `FRONTEND_URL`, and `CORS_ORIGINS`.
2. Build, migrate, and start the production stack:
   ```bash
   docker compose -f infra/docker-compose.prod.yml build
   docker compose -f infra/docker-compose.prod.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy
   docker compose -f infra/docker-compose.prod.yml up -d --remove-orphans
   ```
   Caddy automatically provisions TLS certificates for `APP_DOMAIN` and proxies `/v1/*` and `/v1/arbitrage/stream` to `api:3000`.

## CI/CD & GitHub Secrets

Pushes to `main` trigger [`.github/workflows/main-e2e-deploy.yml`](.github/workflows/main-e2e-deploy.yml), which runs the E2E suite against `infra/docker-compose.e2e.yml` and then deploys to the VPS via SSH when configured.

Required GitHub Repository Secrets for VPS deployment:

- `VPS_HOST`: VPS hostname or IP address
- `VPS_USER`: SSH username
- `VPS_SSH_KEY`: Private SSH key with access to `VPS_USER@VPS_HOST`
- `VPS_APP_DIR`: Absolute path to the cloned repository on the VPS
