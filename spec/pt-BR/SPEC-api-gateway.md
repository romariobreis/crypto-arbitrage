# Spec: API Gateway (NestJS + Fastify REST & SSE) — V1

Module ID: `api-gateway`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-identity.md](./SPEC-identity.md), [SPEC-arbitrage-engine.md](./SPEC-arbitrage-engine.md)

## Objective

Expor a API HTTP e de streaming em tempo real (**SSE**) em **NestJS + Fastify** (`apps/api`) para alimentar o dashboard Spot × Spot, a página de detalhe da oportunidade, a calculadora de lucro líquido e o monitoramento de saúde das 10 exchanges.

## Tech Stack

- **Framework:** NestJS 11 + `@nestjs/platform-fastify`
- **Streaming:** Server-Sent Events (`@Sse()` / Fastify raw stream com `X-Accel-Buffering: no`)
- **Cache / PubSub:** Redis 7 (`ioredis`)
- **Banco:** PostgreSQL 16 (Prisma `@arb/database`)
- **Segurança & Proteção:** JWT Guard (`identity`), `@nestjs/throttler`, Zod validation
- **Testes:** Vitest 2.x + Fastify `app.inject()`

## Commands

```bash
# Rodar API em desenvolvimento
pnpm --filter @arb/api dev

# Build, typecheck, lint e testes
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
│       └── exchange-url-builder.service.ts  # Gera links diretos de trade para cada uma das 10 exchanges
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

Todos os endpoints abaixo exigem autenticação JWT válida (exceto `/v1/health`), com proteção por `@nestjs/throttler` (60 req/min por usuário nas rotas REST; SSE isento de throttling por evento, limitado a 5 conexões simultâneas por usuário).

| Método | Rota | Tipo | Descrição |
|---|---|---|---|
| `GET` | `/v1/health` | JSON (público) | Liveness/readiness (Postgres + Redis) para Docker/CI |
| `GET` | `/v1/arbitrage` | JSON | Lista oportunidades filtradas (`disabledRoutes`, `search`, `spreadMin`, `volumeMin`, `networkMatch`, `onlyFavorites`, `sortBy`, `sortDir`) + KPIs (`totalOpportunities`, `netProfitableCount`, `bestSpread`, `totalLiquidityUsd`, `activeRoutes`, `totalRoutes: 90`) |
| `GET` | `/v1/arbitrage/stream` | SSE | Emite snapshot inicial + atualizações em tempo real de `arb:opportunities` + heartbeat a cada 15s (`X-Accel-Buffering: no`) |
| `GET` | `/v1/arbitrage/:id` | JSON | Detalhe da oportunidade com `depth` garantido sob demanda, redes compatíveis, taxas detalhadas e URLs diretas (`buyExchangeUrl`, `sellExchangeUrl`) |
| `GET` | `/v1/book` | JSON | Order book (`?pair=ENS-USDT&exchange=okx`): `bids`, `asks`, `availableBuy`, `availableSell` (cache 4 min) |
| `POST` | `/v1/calculator/simulate` | JSON | Simula investimento (`{ opportunityId, investmentUsd }`) retornando `buyQty`, `buyFeeUsd`, `sellTotalUsd`, `sellFeeUsd`, `withdrawFeeUsd`, `grossProfitUsd`, `netProfitUsd`, `netProfitPct`, `executable` |
| `GET` | `/v1/health/exchanges` | JSON | Status de saúde das 10 exchanges (`healthy`, `degraded`, `down`, `activeSource`, `stalenessSeconds`, `latencyP50Ms`, `latencyP95Ms`) |
| `GET` | `/v1/fx/usdt-brl` | JSON | Cotação atual `USDT/BRL` + timestamp |

## Links Diretos para as 10 Exchanges (`exchange-url-builder.service.ts`)

Cada oportunidade no detalhe e na tabela inclui URLs diretas para o par Spot correto em cada uma das 10 exchanges (ex.: Binance `.../trade/ENS_USDT`, OKX `.../trade-spot/ens-usdt`, Bybit `.../trade/spot/ENS/USDT`, Gate.io `.../trade/ENS_USDT`, Coinbase `.../advanced-trade/spot/ENS-USDT`, Bitget `.../spot/ENSUSDT`, Kraken `.../app/trade/ens-usdt`, KuCoin `.../trade/ENS-USDT`, MEXC `.../exchange/ENS_USDT`, Crypto.com `.../exchange/trade/ENS_USDT`).

## Code Style

- Respostas HTTP padronizadas e validadas com DTOs Zod.
- Streams SSE devem limpar subscrições Redis imediatamente no evento `close` da conexão (`req.raw.on('close', ...)`), evitando memory leaks.

## Testing Strategy

- **Unitários (Vitest):** filtros combinados, ordenação, simulação da calculadora e geração de URLs para as 10 exchanges.
- **Integração:** testes com `app.inject()` no Fastify + Redis/Postgres reais (`docker-compose.dev.yml`), incluindo abertura e recebimento de evento inicial no SSE `/v1/arbitrage/stream`.
- **Cobertura mínima:** ≥ 85%.

## Boundaries

- **Always:**
  - Incluir `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no` nas respostas SSE.
  - Garantir que `GET /v1/arbitrage/:id` retorne `404` limpo se o ID não existir mais no cache.
- **Ask first:**
  - Alterar limites de throttling ou número máximo de conexões SSE simultâneas.
- **Never:**
  - Consultar APIs privadas das exchanges diretamente a partir do `api-gateway` (toda coleta passa por `ingestion`, `metadata` ou cache do `arbitrage-engine`).

## Success Criteria

- [ ] `GET /v1/arbitrage` aplica corretamente todos os filtros (matriz, busca, spreadMin, volumeMin, rede comum, favoritos) e calcula os 5 KPIs.
- [ ] `GET /v1/arbitrage/stream` entrega eventos SSE em tempo real e encerra recursos ao desconectar.
- [ ] `GET /v1/arbitrage/:id` retorna `depth`, redes, taxas e URLs corretas das 10 exchanges.
- [ ] `POST /v1/calculator/simulate` calcula breakdown idêntico ao domínio para qualquer valor em USDT.
- [ ] Cobertura ≥ 85%.

## Out of Scope (Deferred)

- GraphQL e WebSockets cliente-servidor (V2).
- Endpoints de histórico 7d/backtest e API Keys públicas para terceiros (V2).

## Open Questions

- Nenhuma pendência bloqueante.
