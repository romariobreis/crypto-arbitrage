# Spec: Foundation (Monorepo, Shared Contracts & Local Infra) — V1

Module ID: `foundation`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)

## Objective

Estabelecer a fundação técnica do monorepo TypeScript para suportar a arquitetura distribuída **Event-Driven + Hexagonal** da plataforma de arbitragem Spot × Spot (10 exchanges). Este módulo entrega:

1. **Workspace monorepo** (`pnpm` + Turborepo) com build, lint, typecheck e testes orquestrados.
2. **Pacotes compartilhados de contratos e domínio** (`@arb/domain`, `@arb/contracts`, `@arb/config`, `@arb/database`) que definem as fronteiras tipadas entre os 4 serviços (`ingestion`, `metadata`, `arbitrage-engine`, `api`) e o frontend (`web`).
3. **Infraestrutura local reproduzível** via Docker Compose (PostgreSQL 16 + Redis 7) com healthchecks e script de bootstrap de ambiente (`.env.example`).
4. **Esqueleto de CI** (GitHub Actions) validando lint, typecheck e unit tests em Pull Requests.

**Por quê:** Garante que todos os módulos seguintes (`identity`, `market-ingestion`, `exchange-metadata`, `arbitrage-engine`, `api-gateway`, `web-dashboard`) compartilhem os mesmos tipos de domínio, chaves/canais Redis, validação de variáveis de ambiente e convenções de código desde o primeiro commit, sem acoplamento acidental.

## Assumptions

- Node.js **22 LTS** e `pnpm` **9+** como gerenciador de pacotes.
- **PostgreSQL 16** (com Prisma ORM) e **Redis 7** (Streams + Pub/Sub + Cache) como infraestrutura base.
- **Vitest** como runner padrão para testes unitários e de integração nos pacotes TypeScript.
- **Zod** para validação de contratos de eventos e variáveis de ambiente em runtime.
- Os nomes canônicos das 10 exchanges são fixos em um enum compartilhado: `binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`.

## Tech Stack

- **Runtime:** Node.js 22 LTS, TypeScript 5.6+ (`strict: true`, `noUncheckedIndexedAccess: true`)
- **Monorepo:** `pnpm` workspaces + Turborepo
- **Validação & Contratos:** Zod 3.x
- **ORM / Banco:** Prisma 6.x + PostgreSQL 16
- **Broker / Cache:** Redis 7 (cliente `ioredis`)
- **Qualidade:** ESLint 9 (flat config) + Prettier + `tsc --noEmit`
- **Testes:** Vitest 2.x

## Commands

```bash
# Instalar dependências do monorepo
pnpm install --frozen-lockfile

# Subir infraestrutura local (Postgres + Redis)
docker compose -f infra/docker-compose.dev.yml up -d

# Gerar Prisma Client e aplicar migrations
pnpm --filter @arb/database prisma:generate
pnpm --filter @arb/database prisma:migrate:dev

# Build de todos os pacotes e apps
pnpm turbo run build

# Verificação de tipos (strict)
pnpm turbo run typecheck

# Lint e formatação
pnpm turbo run lint
pnpm format:check

# Testes unitários e de contrato com cobertura
pnpm turbo run test -- --coverage
```

## Project Structure

```text
crypto-arbitrage/
├── apps/
│   ├── api/                 # NestJS + Fastify (api-gateway + identity)
│   ├── ingestion/           # Serviço de WebSockets diretos + failover CCXT
│   ├── metadata/            # Worker de redes, taxas read-only e USDT/BRL
│   ├── arbitrage-engine/    # Motor Spot × Spot + VWAP depth
│   └── web/                 # Frontend React + Vite
├── packages/
│   ├── domain/              # Entidades puras, enums (ExchangeId), cálculos puros (spread/VWAP)
│   ├── contracts/           # Schemas Zod de eventos Redis, canais/streams, DTOs compartilhados
│   ├── config/              # Carregamento e validação tipada de variáveis de ambiente
│   └── database/            # Schema Prisma, migrations e PrismaService/Client compartilhado
├── infra/
│   ├── docker-compose.dev.yml   # Postgres 16 + Redis 7 para desenvolvimento/testes
│   └── docker-compose.prod.yml  # Reservado para módulo delivery-ci
├── e2e/                     # Reservado para módulo delivery-ci (Playwright)
├── docs/{en,pt-BR}/intent/  # Declaração de intenção confirmada
├── spec/{en,pt-BR}/         # Capability Map e especificações por módulo
├── tasks/{en,pt-BR}/        # Plano de implementação e checklist de tarefas
├── .github/workflows/       # CI (PR checks + futuro E2E no merge para main)
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

## Shared Contracts (Boundaries provided by `foundation`)

1. **`@arb/domain`**:
   - `EXCHANGE_IDS`: `['binance', 'okx', 'bybit', 'gateio', 'coinbase', 'bitget', 'kraken', 'kucoin', 'mexc', 'cryptocom'] as const`
   - `NormalizedPair`: formato canônico `BASE-QUOTE` (ex.: `BTC-USDT`, `ETH-USDT`).
   - Interfaces de portas Hexagonais base (`Clock`, `Logger`, `EventBus`).
2. **`@arb/contracts`**:
   - Canais/Streams Redis nomeados em constantes:
     - `REDIS_CHANNELS.TICK_UPDATES` (`arb:ticks`)
     - `REDIS_CHANNELS.OPPORTUNITY_UPDATES` (`arb:opportunities`)
     - `REDIS_KEYS.TICK_HASH(exchange)` (`arb:cache:ticks:{exchange}`)
     - `REDIS_KEYS.METADATA_HASH(exchange)` (`arb:cache:metadata:{exchange}`)
     - `REDIS_KEYS.ORDERBOOK(exchange, pair)` (`arb:cache:book:{exchange}:{pair}`)
     - `REDIS_KEYS.EXCHANGE_HEALTH(exchange)` (`arb:health:{exchange}`)
   - Schemas Zod validáveis para `NormalizedTickEvent`, `ExchangeMetadataSnapshot`, `OpportunityEvent`, `DepthBandResult`.
3. **`@arb/config`**:
   - Helper `loadEnv(schema)` que falha rapidamente (*fail-fast*) no boot com mensagem clara se alguma variável obrigatória estiver ausente ou inválida.
4. **`@arb/database`**:
   - Configuração base do Prisma apontando para `DATABASE_URL` (PostgreSQL 16), inicialmente com schema mínimo válido (`healthcheck` / pronto para receber modelos de `identity`, `exchange-metadata` e snapshots).

## Code Style

- **Arquitetura Hexagonal:** pastas `domain/` não podem importar nada de `infra/`, NestJS, Prisma, CCXT ou `ioredis` (regra reforçada por lint/boundaries).
- **Nomenclatura:** `kebab-case` para arquivos e diretórios, `PascalCase` para tipos/classes, `camelCase` para funções/variáveis, `SCREAMING_SNAKE_CASE` para constantes de configuração/canais.
- **Imutabilidade e validação nas bordas:** todo payload externo (Redis, HTTP, WS) é validado via Zod antes de entrar no domínio.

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

- **Framework:** Vitest configurado por workspace no Turborepo.
- **Localização:** testes unitários co-localizados (`*.spec.ts`) para domínio/contratos; testes de integração de infraestrutura em `tests/integration/*.integration.spec.ts`.
- **Cobertura mínima para `foundation`:** ≥ 90% em `@arb/domain`, `@arb/contracts` e `@arb/config`.
- **O que testar:** validação positiva e negativa de todos os schemas Zod, normalização de pares, carregamento *fail-fast* de variáveis de ambiente, conectividade real com PostgreSQL e Redis via `docker-compose.dev.yml`.

## Boundaries

- **Always:**
  - Rodar `pnpm turbo run typecheck lint test` antes de concluir qualquer tarefa.
  - Validar inputs externos com Zod nas fronteiras entre serviços.
  - Manter `packages/domain` 100% livre de dependências de infraestrutura/I/O.
  - Atualizar `.env.example` sempre que uma nova variável de ambiente for introduzida.
- **Ask first:**
  - Alterar o schema Prisma ou adicionar migrations destrutivas.
  - Adicionar novas dependências externas ao monorepo.
  - Alterar workflows de CI/CD ou portas/serviços do Docker Compose.
- **Never:**
  - Commitar arquivos `.env`, chaves de API das exchanges ou segredos OAuth/JWT.
  - Desabilitar regras de TypeScript (`@ts-ignore`, `any` sem justificativa) ou pular testes para ficar verde.
  - Acoplar um serviço diretamente ao banco de dados ou internals de outro serviço fora dos contratos de `@arb/contracts` e `@arb/database`.

## Success Criteria

- [ ] `pnpm install` e `pnpm turbo run build typecheck lint test` executam com código de saída `0` em um ambiente limpo.
- [ ] `docker compose -f infra/docker-compose.dev.yml up -d` sobe PostgreSQL 16 e Redis 7 com healthchecks `healthy`.
- [ ] `@arb/database` gera o Prisma Client e executa uma migration inicial sem erros contra o Postgres local.
- [ ] `@arb/contracts` valida e rejeita corretamente payloads de `NormalizedTickEvent`, `ExchangeMetadataSnapshot` e `OpportunityEvent` em testes unitários (cobertura ≥ 90%).
- [ ] `@arb/config` falha com mensagem explícita quando variáveis obrigatórias estão ausentes.
- [ ] Workflow de CI em `.github/workflows/ci.yml` existe e define jobs de `lint`, `typecheck` e `test` para PRs.

## Out of Scope (Deferred)

- **Schema de usuários/auth/preferências:** pertence ao módulo `identity`.
- **Conectores WebSocket e CCXT das 10 exchanges:** pertencem a `market-ingestion` e `exchange-metadata`.
- **Cálculo de oportunidades, VWAP e SSE:** pertencem a `arbitrage-engine` e `api-gateway`.
- **Docker Compose de produção, Nginx/Caddy e E2E Playwright:** pertencem a `delivery-ci`.

## Resolved Decisions

1. **VPS Hostinger specs:** Ainda não definidas — limites de memória/CPU dos containers serão configuráveis via `.env` e calibrados no módulo `delivery-ci`.
2. **Prisma migrations em produção:** Executadas como passo explícito no pipeline de deploy via container *one-off* (`docker compose run --rm api pnpm --filter @arb/database prisma:migrate:deploy`) antes do `docker compose up -d`.
