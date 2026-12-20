# Spec: Delivery & CI/CD (Playwright E2E, GitHub Actions & Hostinger VPS) — V1

Module ID: `delivery-ci`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-web-dashboard.md](./SPEC-web-dashboard.md)

## Objective

Garantir entrega contínua e operação estável em produção através de:

1. **Suíte de testes E2E (Playwright)** cobrindo os fluxos críticos do usuário ponta a ponta contra a stack real containerizada.
2. **Pipeline GitHub Actions** que valida PRs (`ci.yml`) e, a cada **merge na branch `main`**, executa automaticamente os **testes E2E** antes de liberar o deploy (`main-e2e-deploy.yml`).
3. **Empacotamento de produção (`infra/docker-compose.prod.yml` + Caddy)** otimizado para rodar todos os serviços na **VPS da Hostinger** com HTTPS automático, SSE sem buffering e migrations explícitas.

## Tech Stack

- **E2E:** Playwright (`@playwright/test`)
- **CI/CD:** GitHub Actions (Docker Buildx + SSH deploy action / `appleboy/ssh-action` ou script SSH)
- **Reverse Proxy & TLS:** Caddy 2 (HTTPS automático Let's Encrypt + `flush_interval -1` para SSE)
- **Containers:** Docker multi-stage builds (Node 22 Alpine) + Docker Compose v2

## Commands

```bash
# Subir stack de teste E2E (com INGESTION_MODE=mock)
docker compose -f infra/docker-compose.e2e.yml up -d --build

# Rodar suíte E2E Playwright
pnpm --filter @arb/e2e test

# Deploy manual equivalente na VPS Hostinger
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
│       ├── auth-and-preferences.spec.ts   # Registro/login JWT, tema claro/escuro, PT-BR/EN
│       ├── dashboard-matrix-sse.spec.ts   # Matriz 10x10, toggle rotas, filtros, SSE ao vivo
│       └── opportunity-detail.spec.ts     # Detalhe, redes, book, VWAP, calculadora, links
├── infra/
│   ├── docker/
│   │   ├── api.Dockerfile
│   │   ├── worker.Dockerfile              # Parameterizado para ingestion / metadata / arbitrage-engine
│   │   └── web.Dockerfile
│   ├── caddy/
│   │   └── Caddyfile                      # Serve SPA + proxy /v1/* com SSE flush_interval -1
│   ├── docker-compose.e2e.yml
│   └── docker-compose.prod.yml
└── .github/workflows/
    ├── ci.yml                             # PRs: lint, typecheck, build, unit/integration tests
    └── main-e2e-deploy.yml                # Push/merge na main: E2E obrigatório -> Migration -> Deploy VPS
```

## Fluxo E2E Determinístico (`INGESTION_MODE=mock`)

Para que os testes E2E no GitHub Actions sejam rápidos, sem flakiness de rede e independentes de rate-limits das 10 exchanges:
- O `docker-compose.e2e.yml` sobe `postgres`, `redis`, `api`, `arbitrage-engine`, `ingestion` (em `INGESTION_MODE=mock`, publicando ticks determinísticos de pares como `ENS-USDT`, `BTC-USDT`, `SOL-USDT`) e `web`.
- **Cenários obrigatórios no Playwright:**
  1. Cadastro/login JWT e persistência da sessão após reload.
  2. Alternância de tema (`dark` ↔ `light`) e idioma (`pt-BR` ↔ `en`) refletindo imediatamente na UI e persistindo após reload.
  3. Matriz 10×10: desabilitar uma rota ativa remove a oportunidade correspondente da tabela; `Limpar` / `Selecionar todos` funcionam; preferência persiste no Postgres.
  4. Filtros: busca por par, `Rede comum`, `Favoritos` e `Spread mín.`.
  5. Navegação para `/opportunities/:id`: exibe cards Compra/Venda com links externos corretos, Redes Compatíveis, Book de Ordens, tabela VWAP e Calculadora recalculando ao clicar nos atalhos (`5k`, `10k`).

## Pipeline GitHub Actions & Deploy na VPS Hostinger

1. **Trigger `push` na branch `main`** (após PR aprovada e mergeada):
   - **Job 1 (`e2e`):** sobe `docker-compose.e2e.yml`, roda `prisma migrate deploy`, executa `playwright test`. Em caso de falha, faz upload do `playwright-report/` como artifact e **bloqueia o deploy**.
   - **Job 2 (`deploy`, `needs: e2e`):** só executa se `e2e` passar e os secrets de VPS (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_APP_DIR`) estiverem configurados:
     1. Conecta via SSH na VPS da Hostinger e atualiza o repositório (`git fetch && git reset --hard origin/main`).
     2. Builda as imagens de produção (`docker compose -f infra/docker-compose.prod.yml build`).
     3. Executa **migration explícita** antes de subir a nova API:
        `docker compose -f infra/docker-compose.prod.yml run --rm api pnpm --filter @arb/database prisma:migrate:deploy`
     4. Sobe os containers (`docker compose -f infra/docker-compose.prod.yml up -d --remove-orphans`).
     5. Verifica healthcheck em `https://<dominio>/v1/health`.

## Configuração de Produção (Hostinger VPS)

- **Caddy:** TLS automático Let's Encrypt, compressão zstd/gzip para assets estáticos e `flush_interval -1` para `/v1/arbitrage/stream`.
- **Resiliência:** `restart: unless-stopped`, rotação de logs JSON (`max-size: 10m`, `max-file: 3`), limites de memória configuráveis via variáveis no `.env` (`MEM_LIMIT_API`, `MEM_LIMIT_INGESTION`, `MEM_LIMIT_METADATA`, `MEM_LIMIT_ENGINE`, `MEM_LIMIT_POSTGRES`, `MEM_LIMIT_REDIS`).

## Code Style

- Dockerfiles multi-stage usando `pnpm deploy --prod` para manter imagens enxutas e sem `devDependencies`.
- Testes Playwright nunca usam `waitForTimeout()` fixo; usam assertions auto-retry (`expect(locator).toBeVisible()`).

## Testing Strategy

- A própria suíte Playwright E2E é a verificação principal deste módulo, rodando localmente via `docker-compose.e2e.yml` e automaticamente no GitHub Actions em todo merge para `main`.

## Boundaries

- **Always:**
  - Bloquear o job `deploy` se qualquer teste E2E falhar (`needs: e2e`).
  - Executar `prisma migrate deploy` como passo explícito antes de reiniciar a API.
- **Ask first:**
  - Alterar portas expostas, domínio no Caddyfile ou política de rede do Docker.
- **Never:**
  - Fazer deploy direto para `main` pulando E2E.
  - Commitar chaves SSH, `.env` de produção ou credenciais da VPS no repositório.

## Success Criteria

- [ ] `docker compose -f infra/docker-compose.e2e.yml up -d` + `pnpm --filter @arb/e2e test` passam 100% dos cenários obrigatórios sem flakiness.
- [ ] Workflow `.github/workflows/main-e2e-deploy.yml` executa E2E automaticamente no merge para `main` e condiciona o deploy ao sucesso do E2E.
- [ ] `infra/docker-compose.prod.yml` + `Caddyfile` servem o app com HTTPS, SSE em tempo real sem buffering e limites configuráveis via `.env`.

## Out of Scope (Deferred)

- Orquestração Kubernetes / multi-nó (V2+).
- Stack de observabilidade externa (Prometheus/Grafana/Sentry — V2).

## Open Questions

- Nenhuma pendência bloqueante (limites de memória serão ajustados quando você definir o plano da VPS Hostinger).
