# Spec: Delivery & CI/CD (Playwright E2E, GitHub Actions & Hostinger VPS) — V1

Module ID: `delivery-ci`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-web-dashboard.md](./SPEC-web-dashboard.md)

## Objective

Ensure continuous delivery and stable production operation through:

1. **E2E test suite (Playwright)** covering critical end-to-end user flows against the real containerized stack.
2. **GitHub Actions pipeline** that validates PRs (`ci.yml`) and, on every **merge to `main`**, automatically runs the **E2E tests** before releasing the deploy (`main-e2e-deploy.yml`).
3. **Production packaging (`infra/docker-compose.prod.yml` + Caddy)** optimized to run all services on the **Hostinger VPS** with automatic HTTPS, unbuffered SSE, and explicit migrations.

## Tech Stack

- **E2E:** Playwright (`@playwright/test`)
- **CI/CD:** GitHub Actions (Docker Buildx + SSH deploy action / `appleboy/ssh-action` or SSH script)
- **Reverse Proxy & TLS:** Caddy 2 (automatic Let's Encrypt HTTPS + `flush_interval -1` for SSE)
- **Containers:** Docker multi-stage builds (Node 22 Alpine) + Docker Compose v2

## Commands

```bash
# Start E2E test stack (with INGESTION_MODE=mock)
docker compose -f infra/docker-compose.e2e.yml up -d --build

# Run Playwright E2E suite
pnpm --filter @arb/e2e test

# Equivalent manual deploy on Hostinger VPS
docker compose -f infra/docker-compose.prod.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy
docker compose -f infra/docker-compose.prod.yml up -d --build --remove-orphans
```

## Project Structure

```text
├── e2e/
│   ├── playwright.config.ts
│   ├── fixtures/
│   │   └── auth.fixture.ts
│   └── tests/
│       ├── auth-and-preferences.spec.ts   # JWT register/login, light/dark theme, PT-BR/EN
│       ├── dashboard-matrix-sse.spec.ts   # 10x10 matrix, route toggle, filters, live SSE
│       └── opportunity-detail.spec.ts     # Detail, networks, book, VWAP, calculator, links
├── infra/
│   ├── docker/
│   │   ├── api.Dockerfile
│   │   ├── worker.Dockerfile              # Parameterized for ingestion / metadata / arbitrage-engine
│   │   └── web.Dockerfile
│   ├── caddy/
│   │   └── Caddyfile                      # Serves SPA + /v1/* proxy with SSE flush_interval -1
│   ├── docker-compose.e2e.yml
│   └── docker-compose.prod.yml
└── .github/workflows/
    ├── ci.yml                             # PRs: lint, typecheck, build, unit/integration tests
    └── main-e2e-deploy.yml                # Push/merge to main: mandatory E2E -> Migration -> VPS Deploy
```

## Deterministic E2E Flow (`INGESTION_MODE=mock`)

To keep E2E tests in GitHub Actions fast, free of network flakiness, and independent from rate limits across the 10 exchanges:
- `docker-compose.e2e.yml` starts `postgres`, `redis`, `api`, `arbitrage-engine`, `ingestion` (in `INGESTION_MODE=mock`, publishing deterministic ticks for pairs such as `ENS-USDT`, `BTC-USDT`, `SOL-USDT`), and `web`.
- **Mandatory Playwright scenarios:**
  1. JWT register/login and session persistence after reload.
  2. Theme (`dark` ↔ `light`) and language (`pt-BR` ↔ `en`) switching reflected immediately in the UI and persisting after reload.
  3. 10×10 matrix: disabling an active route removes the corresponding opportunity from the table; `Clear` / `Select all` work; preference persists in Postgres.
  4. Filters: pair search, `Common network`, `Favorites`, and `Min. spread`.
  5. Navigation to `/opportunities/:id`: displays Buy/Sell cards with correct external links, Compatible Networks, Order Book, VWAP table, and Calculator recalculating on quick presets (`5k`, `10k`).

## GitHub Actions Pipeline & Hostinger VPS Deploy

1. **Trigger `push` on branch `main`** (after PR approval and merge):
   - **Job 1 (`e2e`):** brings up `docker-compose.e2e.yml`, runs `prisma migrate deploy`, executes `playwright test`. On failure, uploads `playwright-report/` as an artifact and **blocks the deploy**.
   - **Job 2 (`deploy`, `needs: e2e`):** only runs if `e2e` passes and VPS secrets (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_APP_DIR`) are configured:
     1. Connects via SSH to the Hostinger VPS and updates the repository (`git fetch && git reset --hard origin/main`).
     2. Builds the production images (`docker compose -f infra/docker-compose.prod.yml build`).
     3. Runs an **explicit migration** before starting the new API:
        `docker compose -f infra/docker-compose.prod.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy`
     4. Starts the containers (`docker compose -f infra/docker-compose.prod.yml up -d --remove-orphans`).
     5. Checks the healthcheck at `https://<domain>/v1/health`.

## Production Configuration (Hostinger VPS)

- **Caddy:** automatic Let's Encrypt TLS, zstd/gzip compression for static assets, and `flush_interval -1` for `/v1/arbitrage/stream`.
- **Resilience:** `restart: unless-stopped`, JSON log rotation (`max-size: 10m`, `max-file: 3`), memory limits configurable via `.env` variables (`MEM_LIMIT_API`, `MEM_LIMIT_INGESTION`, `MEM_LIMIT_METADATA`, `MEM_LIMIT_ENGINE`, `MEM_LIMIT_POSTGRES`, `MEM_LIMIT_REDIS`).

## Code Style

- Multi-stage Dockerfiles using `pnpm deploy --prod` to keep images lean and free of `devDependencies`.
- Playwright tests never use fixed `waitForTimeout()`; they use auto-retrying assertions (`expect(locator).toBeVisible()`).

## Testing Strategy

- The Playwright E2E suite itself is the primary verification for this module, running locally via `docker-compose.e2e.yml` and automatically in GitHub Actions on every merge to `main`.

## Boundaries

- **Always:**
  - Block the `deploy` job if any E2E test fails (`needs: e2e`).
  - Run `prisma migrate deploy` as an explicit step before restarting the API.
- **Ask first:**
  - Change exposed ports, the domain in the Caddyfile, or Docker network policy.
- **Never:**
  - Deploy directly to `main` skipping E2E.
  - Commit SSH keys, production `.env` files, or VPS credentials to the repository.

## Success Criteria

- [ ] `docker compose -f infra/docker-compose.e2e.yml up -d` + `pnpm --filter @arb/e2e test` pass 100% of mandatory scenarios without flakiness.
- [ ] Workflow `.github/workflows/main-e2e-deploy.yml` runs E2E automatically on merge to `main` and gates deploy on E2E success.
- [ ] `infra/docker-compose.prod.yml` + `Caddyfile` serve the app with HTTPS, unbuffered real-time SSE, and `.env`-configurable limits.

## Out of Scope (Deferred)

- Kubernetes / multi-node orchestration (V2+).
- External observability stack (Prometheus/Grafana/Sentry — V2).

## Open Questions

- No blocking open questions (memory limits will be tuned once you define the Hostinger VPS plan).
