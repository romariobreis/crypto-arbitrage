# Spec: Market Ingestion (Direct WebSockets + CCXT Failover) — V1

Module ID: `market-ingestion`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Construir o microserviço standalone `apps/ingestion` responsável por coletar preços Spot (`bid`, `ask`, `bidQty`, `askQty`, `volume24hUsd`) em **latência ultrabaixa** para as **10 exchanges** (`binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`), com **failover automático em 3 camadas** para garantir continuidade operacional caso WebSockets ou APIs individuais falhem.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **WebSocket:** `ws` 8.x (conexões diretas nativas)
- **Failover REST:** `ccxt` 4.x (`fetchTickers` Spot) + `undici` para REST direto
- **Mensageria / Cache:** Redis 7 (`ioredis`)
- **Contratos:** `@arb/domain`, `@arb/contracts`, `@arb/config`
- **Testes:** Vitest 2.x

## Commands

```bash
# Rodar serviço de ingestão em desenvolvimento
pnpm --filter @arb/ingestion dev

# Rodar em modo determinístico/mock (usado em E2E)
INGESTION_MODE=mock pnpm --filter @arb/ingestion start

# Build, typecheck, lint e testes
pnpm --filter @arb/ingestion build typecheck lint test
```

## Project Structure

```text
apps/ingestion/src/
├── domain/
│   ├── ports/
│   │   ├── market-data-source.port.ts
│   │   ├── tick-publisher.port.ts
│   │   └── health-reporter.port.ts
│   └── services/
│       ├── pair-normalizer.service.ts     # XBT/USDT, BTCUSDT, BTC_USDT -> BTC-USDT
│       └── failover-state-machine.ts      # ws_direct -> ccxt_rest_fallback -> direct_rest_fallback
├── application/
│   └── exchange-ingestion-orchestrator.ts # Gerencia ciclo de vida e staleness por exchange
├── infra/
│   ├── ws/                                # 10 conectores WebSocket diretos (um por exchange)
│   │   ├── binance-ws.connector.ts
│   │   ├── okx-ws.connector.ts
│   │   ├── bybit-ws.connector.ts
│   │   ├── gateio-ws.connector.ts
│   │   ├── coinbase-ws.connector.ts
│   │   ├── bitget-ws.connector.ts
│   │   ├── kraken-ws.connector.ts
│   │   ├── kucoin-ws.connector.ts
│   │   ├── mexc-ws.connector.ts
│   │   └── cryptocom-ws.connector.ts
│   ├── failover/
│   │   ├── ccxt-rest-fallback.adapter.ts
│   │   └── direct-rest-fallback.adapter.ts
│   ├── mock/
│   │   └── deterministic-feed.adapter.ts  # Para testes E2E (INGESTION_MODE=mock)
│   └── redis/
│       └── redis-tick-publisher.adapter.ts
└── main.ts
```

## Estratégia Híbrida de Coleta e Failover (3 Camadas)

1. **Camada 1 — Primária (`ws_direct`)**:
   - Cada uma das 10 exchanges possui um conector WebSocket dedicado subscrevendo feeds públicos Spot de `bookTicker` / `ticker` (ex.: Binance `!bookTicker`, OKX `tickers`, Bybit `tickers`, Gate.io `spot.tickers`, Coinbase `ticker`, Bitget `tickers`, Kraken `ticker`, KuCoin `/market/ticker:all`, MEXC `spot@public.bookTicker.v3.api`, Crypto.com `ticker`).
   - Reconexão automática com backoff exponencial (`1s → 2s → 4s → 8s → 16s` máx. + jitter).
   - Seed inicial de `volume24hUsd` via REST público + refresh a cada **60s** para conectores cujo feed WS não inclui volume 24h.
2. **Camada 2 — Failover Automático (`ccxt_rest_fallback`)**:
   - Monitor de *staleness* verifica cada exchange a cada **5s**.
   - Se o WS estiver desconectado ou sem receber ticks por **> 15s**, a máquina de estados ativa o polling REST via **CCXT** (`fetchTickers`) a cada **5s** para aquela exchange.
   - O failover retorna para `ws_direct` automaticamente quando o WS reconectar e mantiver ticks estáveis por **10s** consecutivos.
3. **Camada 3 — Backup Final (`direct_rest_fallback`)**:
   - Se o CCXT falhar consecutivamente (ex.: erro de parsing ou mudança de API), aciona endpoint REST público direto da exchange.
   - Se nenhuma camada entregar ticks válidos em **30s**, a exchange é marcada como `down` em `arb:health:{exchange}` e seus pares são sinalizados como *stale*.

## Normalização e Publicação no Redis

- **Escopo de pares:** pares Spot cotados em `USDT`, `USDC` e `USD` (com mapeamento `XBT → BTC` na Kraken). Formato canônico `BASE-QUOTE` (ex.: `ENS-USDT`).
- **Publicação:**
  - Atualiza hash `arb:cache:ticks:{exchange}` (campo `pair`) com o último `NormalizedTickEvent` (JSON validado por Zod).
  - Publica `NormalizedTickEvent` no canal Pub/Sub `arb:ticks` para consumo imediato pelo `arbitrage-engine`.
  - Atualiza `arb:health:{exchange}` a cada **5s** com `{ status: 'healthy' | 'degraded' | 'down', activeSource, wsState, reconnectCount, stalenessSeconds, symbolCount, staleSymbolCount, restLatencyP50Ms, restLatencyP95Ms, updatedAt }`.

## Code Style

```ts
// apps/ingestion/src/domain/ports/market-data-source.port.ts
export interface MarketDataSourcePort {
  readonly exchange: ExchangeId;
  start(onTick: (tick: NormalizedTickEvent) => void): Promise<void>;
  stop(): Promise<void>;
  getLastTickAtMs(): number | null;
}
```

- Parsing de mensagens WS deve descartar silenciosamente heartbeats/acks sem lançar exceções não tratadas; payloads inválidos incrementam métrica de erro sem derrubar o socket.

## Testing Strategy

- **Unitários (Vitest):**
  - Normalização de símbolos das 10 exchanges (`pair-normalizer.service.spec.ts`).
  - Parsing de payloads reais (fixtures JSON gravadas de cada uma das 10 exchanges — zero chamadas de rede nos testes unitários).
  - Máquina de estados de failover (`ws_direct` → >15s → `ccxt_rest_fallback` → >30s `down` → recuperação após 10s estável).
- **Integração:** publicação real no Redis (`docker-compose.dev.yml`) usando `INGESTION_MODE=mock`.
- **Cobertura mínima:** ≥ 85% em `domain/` e `application/`.

## Boundaries

- **Always:**
  - Respeitar limites de rate limit públicos de cada exchange (especialmente KuCoin token endpoint e REST fallback).
  - Validar todo tick normalizado com `NormalizedTickEventSchema` antes de publicar no Redis.
- **Ask first:**
  - Adicionar novas exchanges ou novos mercados (ex.: Futuros).
- **Never:**
  - Usar credenciais privadas no `apps/ingestion` (apenas feeds públicos de mercado).
  - Propagar exceções de um conector para derrubar as outras 9 exchanges.

## Success Criteria

- [ ] Todos os 10 conectores WS diretos conectam, normalizam pares e publicam `NormalizedTickEvent` em `< 200ms` após recebimento do tick.
- [ ] Simular queda de WS de uma exchange aciona `ccxt_rest_fallback` em ≤ 16s e mantém o feed ativo; restaurar o WS retorna automaticamente para `ws_direct`.
- [ ] Métricas de saúde em `arb:health:{exchange}` refletem `healthy`, `degraded` (>15s) e `down` (>30s) corretamente.
- [ ] Testes unitários cobrem fixtures das 10 exchanges e a máquina de failover com cobertura ≥ 85%.

## Out of Scope (Deferred)

- Mercados futuros/perpétuos e funding rates (V2).
- Coleta de order book completo por streaming WS (order book é consultado sob demanda com cache no `arbitrage-engine`).

## Open Questions

- Nenhuma pendência bloqueante.
