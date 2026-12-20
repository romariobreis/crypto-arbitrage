# Spec: Exchange Metadata (Networks, Real Fees & FX) — V1

Module ID: `exchange-metadata`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Build the standalone worker `apps/metadata` responsible for keeping the data that ensures **accurate net profit** for Spot × Spot arbitrage up to date:

1. **Compatible networks and real-time status** (`depositEnabled`, `withdrawEnabled`) per asset on each of the 10 exchanges.
2. **Real withdrawal fees (`withdrawFee`), minimum withdrawal (`minWithdraw`), and trading fees (`takerFeeRate`)**, fetched via server-side ***read-only* API keys**, with automatic conservative fallback.
3. **`USDT/BRL` FX rate** for display in the dashboard header.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **Collection:** `ccxt` 4.x (`fetchCurrencies`, `fetchTradingFees`) + `undici` (Binance / AwesomeAPI FX)
- **Persistence & Cache:** PostgreSQL 16 (Prisma `@arb/database`) + Redis 7 (`ioredis`)
- **Contracts:** `@arb/domain`, `@arb/contracts`, `@arb/config`
- **Testing:** Vitest 2.x

## Commands

```bash
# Generate Prisma Client after metadata models
pnpm --filter @arb/database prisma:generate

# Run metadata worker locally
pnpm --filter @arb/metadata dev

# Build, typecheck, lint, and tests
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
│   │   ├── ccxt-metadata.adapter.ts       # Uses read-only keys from .env when present
│   │   └── conservative-fallback.table.ts # Explicit fallback (estimated: true)
│   ├── fx/
│   │   └── awesomeapi-fx.adapter.ts       # Binance USDTBRL primary + AwesomeAPI USD-BRL fallback
│   ├── persistence/
│   │   └── prisma-metadata.repository.ts
│   └── redis/
│       └── redis-metadata-cache.adapter.ts
└── main.ts
```

## Collection Strategy, Read-Only Keys & Fallback

1. **Primary (CCXT + server-side *read-only* keys):**
   - Reads optional per-exchange variables from `.env` (e.g., `BINANCE_API_KEY`, `BINANCE_API_SECRET`, `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_PASSPHRASE`, etc.).
   - Calls `fetchCurrencies()` and `fetchTradingFees()` with max concurrency of **4 exchanges simultaneously** and a **10s** timeout per exchange, every **5 minutes**.
   - When successfully fetched via an authenticated API or documented official public exchange endpoint, stores `estimated: false`.
2. **Failover / Conservative Fallback:**
   - If the call fails temporarily, preserves the last valid snapshot from Redis/Postgres for up to **60 minutes**.
   - If no key is configured for the exchange or the snapshot expires (>60 min), applies the **conservative fallback** (`DEFAULT_TAKER_RATE=0.001`, `DEFAULT_WITHDRAWAL_USD=5.0`) and marks `estimated: true` so the UI displays a transparent notice to the user.
3. **Network Normalization:**
   - Maps heterogeneous aliases to canonical codes (`ERC20`, `TRC20`, `BEP20`, `SOL`, `ARBITRUM`, `OPTIMISM`, `POLYGON`, `BASE`, `AVAXC`, `TON`, `BTC`, `LTC`, etc.).
   - Preserves approximate `confirmations` when provided by the exchange.
4. **`USDT/BRL` FX Rate:**
   - Updates every **60s** via **Binance `USDTBRL` primary** (with **AwesomeAPI `USD-BRL` fallback**) and writes to `arb:cache:fx:usdt-brl`.

## Data Model (Prisma)

- **`ExchangeCoinMetadata`**: `id`, `exchange`, `coin` (e.g., `ENS`, `BTC`), `takerFeeRate`, `networks` (typed JSON: `[{ network, rawNetwork, depositEnabled, withdrawEnabled, withdrawFee, minWithdraw, confirmations, withdrawFeeEstimated?: boolean }]`), `estimated` (`boolean`), `takerFeeEstimated?: boolean`, `updatedAt`. Unique index `(exchange, coin)`. For backwards-compatibility, `estimated` remains the aggregate flag (`true` when any fee or status falls back to conservative defaults), while optional `takerFeeEstimated` and `withdrawFeeEstimated` distinguish per-field estimation.

## Code Style

- API keys are never logged; `loadEnv` masks secrets in error messages.
- Network normalization is implemented via a declarative lookup table (`Record<string, CanonicalNetwork>`) in `network-normalizer.service.ts`, without long `if/else` chains.

## Testing Strategy

- **Unit (Vitest):** network name normalization across all 10 exchanges, conservative fallback logic, 60-minute snapshot preservation before marking `estimated: true`, using JSON fixtures.
- **Integration:** Postgres persistence + updating the `arb:cache:metadata:{exchange}` hash in Redis.
- **Minimum coverage:** ≥ 85% in `domain/` and `application/`.

## Boundaries

- **Always:**
  - Handle missing credentials or exchange failures non-fatally (never abort the cycle for other exchanges).
  - Flag `estimated: true` whenever any fee or status comes from static fallback.
- **Ask first:**
  - Change default conservative fees (`DEFAULT_TAKER_RATE`, `DEFAULT_WITHDRAWAL_USD`).
- **Never:**
  - Request trade or withdrawal permissions on configured keys (strictly *read-only*).
  - Store API keys from end users.

## Success Criteria

- [ ] Worker syncs all 10 exchanges every 5 min respecting the 10s timeout and concurrency ≤ 4.
- [ ] Divergent network names (e.g., `ETH` vs `ERC20`, `ARB1` vs `ARBITRUM`) normalize to the same canonical code.
- [ ] A failure on one exchange preserves the valid snapshot for up to 60 min and then applies fallback with `estimated: true`.
- [ ] `arb:cache:fx:usdt-brl` updates every 60s with a working fallback.
- [ ] Test coverage ≥ 85%.

## Out of Scope (Deferred)

- End-user API key registration (V2).
- Historical average on-chain confirmation time (V2).

## Open Questions

- No blocking items.
