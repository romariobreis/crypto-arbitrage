# Spec: Arbitrage Engine (Spot × Spot & VWAP Depth) — V1

Module ID: `arbitrage-engine`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-market-ingestion.md](./SPEC-market-ingestion.md), [SPEC-exchange-metadata.md](./SPEC-exchange-metadata.md)

## Objective

Construir o motor de cálculo `apps/arbitrage-engine` que consome os ticks em tempo real (`arb:ticks`) e os metadados das exchanges (`arb:cache:metadata:*`), avalia oportunidades **Spot × Spot** entre as **10 exchanges** (90 rotas direcionadas), calcula **lucro líquido preciso** (taxas taker + taxa real de saque + compatibilidade de redes) e enriquece o **spread realizável por profundidade (VWAP)** sobre o livro de ofertas real.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **Domínio puro:** `@arb/domain` (cálculos determinísticos de spread, taxas e VWAP)
- **Order Book:** `ccxt` 4.x (`fetchOrderBook`) com fallback REST direto
- **Mensageria / Cache:** Redis 7 (`ioredis`)
- **Snapshot opcional V2:** PostgreSQL 16 (`@arb/database`)
- **Testes:** Vitest 2.x

## Commands

```bash
# Rodar motor de arbitragem em desenvolvimento
pnpm --filter @arb/arbitrage-engine dev

# Build, typecheck, lint e testes
pnpm --filter @arb/arbitrage-engine build typecheck lint test
```

## Project Structure

```text
apps/arbitrage-engine/src/
├── domain/
│   ├── arbitrage-calculator.service.ts    # Spread bruto, seleção de rede, lucro líquido
│   ├── vwap-depth-calculator.service.ts   # Consumo de asks/bids por faixa ($1k/$5k/$10k)
│   └── route-evaluator.service.ts         # Filtros de staleness, outlier (>50%) e 90 rotas
├── application/
│   ├── evaluate-pair-opportunities.use-case.ts
│   └── enrich-depth.use-case.ts           # Singleflight + top-N + timeout 1500ms
├── infra/
│   ├── orderbook/
│   │   ├── ccxt-orderbook.adapter.ts      # Cache Redis 4min + fallback REST direto
│   │   └── exchange-book-limits.ts        # Limite de níveis por exchange (50 / 100 / full)
│   └── redis/
│       ├── redis-tick-subscriber.adapter.ts
│       └── redis-opportunity-publisher.adapter.ts
└── main.ts
```

## Regras de Cálculo e Precisão

1. **Debounce e Validação de Entrada:**
   - Agrupa ticks por `pair` com debounce de **150–200ms**.
   - Descarta qualquer cotação com `staleness > 30s`, `bid <= 0`, `ask <= 0` ou `bid >= ask` corrompido na mesma exchange.
   - Descarta oportunidades com `grossSpreadPct > 50%` (proteção contra ativos com tickers colidentes entre exchanges — ex.: moedas diferentes com mesmo símbolo).
2. **Spread Bruto e Lucro Líquido (`REFERENCE_NOTIONAL_USD = 1000`):**
   - `grossSpreadPct = ((sellBid - buyAsk) / buyAsk) * 100`
   - Filtra apenas oportunidades com `grossSpreadPct >= MIN_GROSS_SPREAD_PCT` (padrão `0.1%`).
   - **Redes compatíveis:** interseção entre redes da moeda base com `buy.withdrawEnabled === true` e `sell.depositEnabled === true`. Seleciona como `recommendedNetwork` a rede ativa de menor custo de saque em USD.
   - Se não houver rede compatível ativa: `executable = false`, `infeasibleReason` = `NO_COMMON_NETWORK` | `WITHDRAW_SUSPENDED` | `DEPOSIT_SUSPENDED`.
   - `takerBuyFeeUsd = notional * buyTakerRate`
   - `takerSellFeeUsd = (notional * (1 + grossSpreadPct / 100)) * sellTakerRate`
   - `withdrawFeeUsd = withdrawFeeCoins * buyAsk`
   - `netProfitUsd = (notional * (grossSpreadPct / 100)) - takerBuyFeeUsd - takerSellFeeUsd - withdrawFeeUsd`
   - `netSpreadPct = (netProfitUsd / notional) * 100`
3. **Spread Realizável por Profundidade (`depth` — VWAP):**
   - Faixas configuráveis via `DEPTH_BANDS_USD` (padrão `1000,5000,10000`).
   - Na compra consome `asks`; na venda consome `bids`. Calcula `vwapBuy`, `vwapSell`, `effectiveSpread`, `filledNotionalBuy`, `filledNotionalSell`, `insufficientLiquidity`, `bookExhaustedBuy` e `bookExhaustedSell` (distinguindo book truncado em 50/100 níveis de falta real de liquidez).
   - **Cache e orçamento de latência:** order book cacheado em `arb:cache:book:{exchange}:{pair}` por **4 minutos**; resultado de `depth` cacheado por **20s** com *singleflight* (colapsa chamadas concorrentes idênticas).
   - Na listagem contínua, enriquece de forma **não-fatal** apenas o top-N (`DEPTH_TOP_N = 5`, timeout `1500ms`). O endpoint de detalhe (`api-gateway`) solicita enriquecimento garantido sob demanda.

## Saída no Redis & Snapshots V2

- Mantém snapshot consolidado das oportunidades ativas em `arb:cache:opportunities` (Hash por `opportunityId` = `${pair}:${buyExchange}:${sellExchange}`).
- Publica atualizações no canal `arb:opportunities` para entrega via SSE pelo `api-gateway`.
- Grava opcionalmente (flag `ENABLE_SNAPSHOT_PERSISTENCE=true`, a cada 60s) snapshots em `OpportunitySnapshot` no Postgres para alimentar o futuro histórico de 7 dias na V2.

## Code Style

```ts
// apps/arbitrage-engine/src/domain/vwap-depth-calculator.service.ts
export interface DepthBandResult {
  notional: number;
  vwapBuy: number;
  vwapSell: number;
  effectiveSpread: number;
  insufficientLiquidity: boolean;
  filledNotionalBuy: number;
  filledNotionalSell: number;
  bookExhaustedBuy: boolean;
  bookExhaustedSell: boolean;
}
```

## Testing Strategy

- **Unitários (TDD obrigatório no domínio):**
  - Cálculo exato de spread bruto, taxas taker + saque e lucro líquido.
  - Seleção da rede recomendada mais barata e classificação correta de `infeasibleReason`.
  - Cálculo VWAP com preenchimento total, preenchimento parcial (`insufficientLiquidity: true`) e truncamento de book (`bookExhausted: true`).
  - Descarte de ticks *stale* (>30s) e outliers (>50%).
- **Cobertura mínima:** ≥ 90% em `domain/` e `application/`.

## Boundaries

- **Always:**
  - Manter enriquecimento de `depth` não-fatal (falha no book omite `depth` ou usa último cache, nunca derruba a oportunidade).
  - Usar `Singleflight` para evitar rajadas de `fetchOrderBook` simultâneas para o mesmo par/exchange.
- **Ask first:**
  - Alterar o limite de outlier (`50%`) ou as faixas padrão de VWAP (`1000,5000,10000`).
- **Never:**
  - Fazer chamadas HTTP de order book no caminho síncrono do cálculo de spread básico.
  - Tratar `bookExhausted` como liquidez suficiente sem sinalizar `filledNotional*`.

## Success Criteria

- [ ] Latência entre chegada do tick no Redis e publicação da oportunidade < 250ms (incluindo debounce de 150–200ms).
- [ ] Lucro líquido e rede recomendada batem exatamente com os cálculos esperados nos testes unitários.
- [ ] VWAP por faixa (`$1k`, `$5k`, `$10k`) diferencia corretamente `insufficientLiquidity` de `bookExhausted`.
- [ ] Cache de order book (4m) + depth (20s) + singleflight evita excesso de requisições às exchanges.
- [ ] Cobertura ≥ 90% em `domain/` e `application/`.

## Out of Scope (Deferred)

- Arbitragem triangular e Spot × Futuros (V2).
- Leitura e exibição de histórico de 7 dias e backtest (V2).

## Open Questions

- Nenhuma pendência bloqueante.
