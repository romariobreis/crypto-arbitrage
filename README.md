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

Run the full containerized stack with deterministic mock ingestion (`INGESTION_MODE=mock`) exposed on `http://localhost:8080`:

```bash
docker compose -f infra/docker-compose.e2e.yml up -d --build --wait
pnpm --filter @arb/e2e test
docker compose -f infra/docker-compose.e2e.yml down -v
```

## Production Deployment

1. Configure `.env` (with `chmod 600 .env`) on the target host with strong `JWT_SECRET`, `JWT_REFRESH_SECRET`, `POSTGRES_USER`, `POSTGRES_DB`, URL-safe (`[A-Za-z0-9._~-]`) `POSTGRES_PASSWORD` and `REDIS_PASSWORD`, `APP_DOMAIN`, `FRONTEND_URL`, `CORS_ORIGINS`, and `GOOGLE_CALLBACK_URL` (e.g. `https://<APP_DOMAIN>/v1/auth/google/callback`).
2. Build, migrate, and start the production stack:
   ```bash
   docker compose --env-file .env -f infra/docker-compose.prod.yml build
   docker compose --env-file .env -f infra/docker-compose.prod.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy
   docker compose --env-file .env -f infra/docker-compose.prod.yml up -d --remove-orphans
   ```
   Caddy automatically provisions TLS certificates for `APP_DOMAIN` and proxies `/v1/*` and `/v1/arbitrage/stream` to `api:3000`.

## Daily Log Files

- **Local development** (`pnpm dev:all` / `pnpm dev:mock`): Aggregated ANSI-stripped terminal output is written to `./logs/dev-YYYY-MM-DD.log` (UTC date, auto-rotating at midnight UTC) and automatically prunes files older than `LOG_RETENTION_DAYS` (default `30`).
- **Production (Hostinger)**: Each backend service (`api`, `ingestion`, `metadata`, `arbitrage-engine`) mirrors stdout/stderr (ANSI-stripped, secrets redacted) to `./logs/<service>-YYYY-MM-DD.log` via `LOG_DIR=/var/log/arb` mounted from `${APP_LOGS_DIR:-../logs}` (relative to `infra/`, or an absolute path) and automatically prunes files older than `LOG_RETENTION_DAYS` (default `30`). For non-compose runs, set `LOG_DIR` directly.

## CI/CD & GitHub Secrets

Pushes to `main` trigger [`.github/workflows/main-e2e-deploy.yml`](.github/workflows/main-e2e-deploy.yml), which runs the E2E suite against `infra/docker-compose.e2e.yml` and then deploys to the VPS via SSH when `vars.VPS_DEPLOY_ENABLED` is set to `'true'`.

Required GitHub Repository Variable & Secrets for VPS deployment:

- `vars.VPS_DEPLOY_ENABLED`: Set to `'true'` to enable automatic deployment on `main`
- `VPS_HOST`: VPS hostname or IP address
- `VPS_USER`: SSH username
- `VPS_SSH_KEY`: Private SSH key with access to `VPS_USER@VPS_HOST`
- `VPS_APP_DIR`: Absolute path to the cloned repository on the VPS
- `VPS_SSH_FINGERPRINT`: Expected SSH host key fingerprint for `VPS_HOST` in `SHA256:...` format
