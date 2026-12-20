# Spec: Exchange Metadata (Networks, Real Fees & FX) — V1

Module ID: `exchange-metadata`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Construir o worker standalone `apps/metadata` responsável por manter atualizados os dados que garantem **precisão no lucro líquido** da arbitragem Spot × Spot:

1. **Redes compatíveis e status em tempo real** (`depositEnabled`, `withdrawEnabled`) por ativo em cada uma das 10 exchanges.
2. **Taxas reais de saque (`withdrawFee`), saque mínimo (`minWithdraw`) e taxas de trade (`takerFeeRate`)**, obtidas via **chaves de API *read-only*** configuradas no servidor, com fallback automático conservador.
3. **Cotação `USDT/BRL`** para exibição no cabeçalho do dashboard.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **Coleta:** `ccxt` 4.x (`fetchCurrencies`, `fetchTradingFees`) + `undici` (Binance / AwesomeAPI FX)
- **Persistência & Cache:** PostgreSQL 16 (Prisma `@arb/database`) + Redis 7 (`ioredis`)
- **Contratos:** `@arb/domain`, `@arb/contracts`, `@arb/config`
- **Testes:** Vitest 2.x

## Commands

```bash
# Gerar Prisma Client após modelos de metadata
pnpm --filter @arb/database prisma:generate

# Rodar worker de metadata localmente
pnpm --filter @arb/metadata dev

# Build, typecheck, lint e testes
pnpm --filter @arb/metadata build typecheck lint test
```

## Project Structure

```text
apps/metadata/src/
├── domain/
│   ├── ports/
│   │   ├── exchange-metadata-source.port.ts
│   │   ├── fx-rate-source.port.ts
│   │   └── metadata-repository.port.ts
│   └── services/
│       └── network-normalizer.service.ts  # ETH/ERC20 -> ERC20, TRX/TRC20 -> TRC20, etc.
├── application/
│   ├── sync-exchange-metadata.use-case.ts
│   └── sync-fx-rate.use-case.ts
├── infra/
│   ├── ccxt/
│   │   ├── ccxt-metadata.adapter.ts       # Usa chaves read-only do .env quando presentes
│   │   └── conservative-fallback.table.ts # Fallback explícito (estimated: true)
│   ├── fx/
│   │   └── awesomeapi-fx.adapter.ts       # Binance USDTBRL primária + fallback AwesomeAPI USD-BRL
│   ├── persistence/
│   │   └── prisma-metadata.repository.ts
│   └── redis/
│       └── redis-metadata-cache.adapter.ts
└── main.ts
```

## Estratégia de Coleta, Chaves Read-Only e Fallback

1. **Primária (CCXT + chaves *read-only* do servidor):**
   - Lê variáveis opcionais por exchange no `.env` (ex.: `BINANCE_API_KEY`, `BINANCE_API_SECRET`, `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_PASSPHRASE`, etc.).
   - Chama `fetchCurrencies()` e `fetchTradingFees()` com concorrência máxima de **4 exchanges simultâneas** e timeout de **10s** por exchange, a cada **5 minutos**.
   - Quando obtido com sucesso via API autenticada ou endpoint público oficial documentado da exchange, grava `estimated: false`.
2. **Failover / Fallback Conservador:**
   - Se a chamada falhar temporariamente, preserva o último snapshot válido do Redis/Postgres por até **60 minutos**.
   - Se não houver chave configurada para a exchange ou o snapshot expirar (>60 min), aplica o **fallback conservador** (`DEFAULT_TAKER_RATE=0.001`, `DEFAULT_WITHDRAWAL_USD=5.0`) e marca `estimated: true` para que a UI exiba o aviso transparente ao usuário.
3. **Normalização de Redes:**
   - Mapeia apelidos heterogêneos para códigos canônicos (`ERC20`, `TRC20`, `BEP20`, `SOL`, `ARBITRUM`, `OPTIMISM`, `POLYGON`, `BASE`, `AVAXC`, `TON`, `BTC`, `LTC`, etc.).
   - Preserva `confirmations` aproximadas quando fornecidas pela exchange.
4. **Cotação `USDT/BRL`:**
   - Atualiza a cada **60s** via **Binance `USDTBRL` primária** (com **fallback AwesomeAPI `USD-BRL`**) e grava em `arb:cache:fx:usdt-brl`.

## Data Model (Prisma)

- **`ExchangeCoinMetadata`**: `id`, `exchange`, `coin` (ex.: `ENS`, `BTC`), `takerFeeRate`, `networks` (JSON tipado: `[{ network, rawNetwork, depositEnabled, withdrawEnabled, withdrawFee, minWithdraw, confirmations, withdrawFeeEstimated?: boolean }]`), `estimated` (`boolean`), `takerFeeEstimated?: boolean`, `updatedAt`. Índice único `(exchange, coin)`. Para retrocompatibilidade, `estimated` permanece como flag agregada (`true` quando qualquer taxa ou status usa fallback conservador), enquanto os campos opcionais `takerFeeEstimated` e `withdrawFeeEstimated` distinguem a estimativa por campo.

## Code Style

- Chaves de API nunca são logadas; `loadEnv` mascara segredos em mensagens de erro.
- Normalização de redes implementada por tabela declarativa (`Record<string, CanonicalNetwork>`) em `network-normalizer.service.ts`, sem cadeias longas de `if/else`.

## Testing Strategy

- **Unitários (Vitest):** normalização de nomes de rede das 10 exchanges, lógica de fallback conservador, preservação de snapshot por 60 min antes de marcar `estimated: true`, usando fixtures JSON.
- **Integração:** persistência no Postgres + atualização do hash `arb:cache:metadata:{exchange}` no Redis.
- **Cobertura mínima:** ≥ 85% em `domain/` e `application/`.

## Boundaries

- **Always:**
  - Tratar ausência de credenciais ou falha de exchange de forma não-fatal (nunca derrubar o ciclo das outras exchanges).
  - Sinalizar `estimated: true` sempre que qualquer taxa ou status vier de fallback estático.
- **Ask first:**
  - Alterar taxas conservadoras padrão (`DEFAULT_TAKER_RATE`, `DEFAULT_WITHDRAWAL_USD`).
- **Never:**
  - Solicitar permissões de trade ou saque nas chaves configuradas (estritamente *read-only*).
  - Armazenar chaves de API de usuários finais.

## Success Criteria

- [ ] Worker sincroniza as 10 exchanges a cada 5 min respeitando timeout de 10s e concorrência ≤ 4.
- [ ] Nomes de rede divergentes (ex.: `ETH` vs `ERC20`, `ARB1` vs `ARBITRUM`) normalizam para o mesmo código canônico.
- [ ] Falha em uma exchange preserva snapshot válido por até 60 min e depois aplica fallback com `estimated: true`.
- [ ] `arb:cache:fx:usdt-brl` é atualizado a cada 60s com fallback funcional.
- [ ] Cobertura de testes ≥ 85%.

## Out of Scope (Deferred)

- Cadastro de API keys por usuários finais (V2).
- Tempo histórico médio de confirmação on-chain (V2).

## Open Questions

- Nenhuma pendência bloqueante.
