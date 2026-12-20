# Spec: Arbitrage Engine (Spot × Spot & VWAP Depth) — V1

Module ID: `arbitrage-engine`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-market-ingestion.md](./SPEC-market-ingestion.md), [SPEC-exchange-metadata.md](./SPEC-exchange-metadata.md)

## Objective

Build the `apps/arbitrage-engine` calculation engine that consumes real-time ticks (`arb:ticks`) and exchange metadata (`arb:cache:metadata:*`), evaluates **Spot × Spot** opportunities across the **10 exchanges** (90 directed routes), computes **accurate net profit** (taker fees + real withdrawal fee + network compatibility), and enriches **realizable spread by depth (VWAP)** over the real order book.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **Pure Domain:** `@arb/domain` (deterministic spread, fee, and VWAP calculations)
- **Order Book:** `ccxt` 4.x (`fetchOrderBook`) with direct REST fallback
- **Messaging / Cache:** Redis 7 (`ioredis`)
- **Optional V2 Snapshot:** PostgreSQL 16 (`@arb/database`)
- **Tests:** Vitest 2.x

## Commands

```bash
# Run arbitrage engine in development
pnpm --filter @arb/arbitrage-engine dev

# Build, typecheck, lint, and tests
pnpm --filter @arb/arbitrage-engine build typecheck lint test
```

## Project Structure

```text
apps/arbitrage-engine/src/
├── domain/
│   ├── arbitrage-calculator.service.ts    # Gross spread, network selection, net profit
│   ├── vwap-depth-calculator.service.ts   # Ask/bid consumption per band ($1k/$5k/$10k)
│   └── route-evaluator.service.ts         # Staleness, outlier (>50%), and 90-route filters
├── application/
│   ├── evaluate-pair-opportunities.use-case.ts
│   └── enrich-depth.use-case.ts           # Singleflight + top-N + 1500ms timeout
├── infra/
│   ├── orderbook/
│   │   ├── ccxt-orderbook.adapter.ts      # 4m Redis cache + direct REST fallback
│   │   └── exchange-book-limits.ts        # Level limit per exchange (50 / 100 / full)
│   └── redis/
│       ├── redis-tick-subscriber.adapter.ts
│       └── redis-opportunity-publisher.adapter.ts
└── main.ts
```

## Calculation and Precision Rules

1. **Debounce and Input Validation:**
   - Groups ticks by `pair` with a **150–200ms** debounce.
   - Discards any quote with `staleness > 30s`, `bid <= 0`, `ask <= 0`, or corrupted `bid >= ask` on the same exchange.
   - Discards opportunities with `grossSpreadPct > 50%` (protection against colliding tickers across exchanges — e.g., different coins sharing the same symbol).
2. **Gross Spread and Net Profit (`REFERENCE_NOTIONAL_USD = 1000`):**
   - `grossSpreadPct = ((sellBid - buyAsk) / buyAsk) * 100`
   - Filters only opportunities with `grossSpreadPct >= MIN_GROSS_SPREAD_PCT` (default `0.1%`).
   - **Compatible networks:** intersection between base-currency networks with `buy.withdrawEnabled === true` and `sell.depositEnabled === true`. Selects the active network with the lowest withdrawal cost in USD as `recommendedNetwork`.
   - If there is no active compatible network: `executable = false`, `infeasibleReason` = `NO_COMMON_NETWORK` | `WITHDRAW_SUSPENDED` | `DEPOSIT_SUSPENDED`.
   - `takerBuyFeeUsd = notional * buyTakerRate`
   - `takerSellFeeUsd = (notional * (1 + grossSpreadPct / 100)) * sellTakerRate`
   - `withdrawFeeUsd = withdrawFeeCoins * buyAsk`
   - `netProfitUsd = (notional * (grossSpreadPct / 100)) - takerBuyFeeUsd - takerSellFeeUsd - withdrawFeeUsd`
   - `netSpreadPct = (netProfitUsd / notional) * 100`
3. **Realizable Spread by Depth (`depth` — VWAP):**
   - Configurable bands via `DEPTH_BANDS_USD` (default `1000,5000,10000`).
   - Consumes `asks` on buy and `bids` on sell. Calculates `vwapBuy`, `vwapSell`, `effectiveSpread`, `filledNotionalBuy`, `filledNotionalSell`, `insufficientLiquidity`, `bookExhaustedBuy`, and `bookExhaustedSell` (distinguishing a book truncated at 50/100 levels from true lack of liquidity).
   - **Cache and latency budget:** order book cached at `arb:cache:book:{exchange}:{pair}` for **4 minutes**; `depth` result cached for **20s** with *singleflight* (collapses identical concurrent calls).
   - On the continuous listing, enriches **non-fatally** only the top-N (`DEPTH_TOP_N = 5`, `1500ms` timeout). The detail endpoint (`api-gateway`) requests guaranteed enrichment on demand.

## Redis Output & V2 Snapshots

- Maintains a consolidated snapshot of active opportunities in `arb:cache:opportunities` (Hash keyed by `opportunityId` = `${pair}:${buyExchange}:${sellExchange}`).
- Publishes updates to the `arb:opportunities` channel for SSE delivery by `api-gateway`.
- Optionally writes (flag `ENABLE_SNAPSHOT_PERSISTENCE=true`, every 60s) snapshots to `OpportunitySnapshot` in Postgres to power the future 7-day history in V2.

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

- **Unit tests (TDD required in domain):**
  - Exact calculation of gross spread, taker + withdrawal fees, and net profit.
  - Selection of the cheapest recommended network and correct classification of `infeasibleReason`.
  - VWAP calculation with full fill, partial fill (`insufficientLiquidity: true`), and book truncation (`bookExhausted: true`).
  - Discarding of *stale* ticks (>30s) and outliers (>50%).
- **Minimum coverage:** ≥ 90% in `domain/` and `application/`.

## Boundaries

- **Always:**
  - Keep `depth` enrichment non-fatal (a book failure omits `depth` or uses the latest cache; never drops the opportunity).
  - Use `Singleflight` to prevent bursts of simultaneous `fetchOrderBook` calls for the same pair/exchange.
- **Ask first:**
  - Change the outlier limit (`50%`) or the default VWAP bands (`1000,5000,10000`).
- **Never:**
  - Make order book HTTP calls on the synchronous path of basic spread calculation.
  - Treat `bookExhausted` as sufficient liquidity without flagging `filledNotional*`.

## Success Criteria

- [ ] Latency between tick arrival in Redis and opportunity publication < 250ms (including 150–200ms debounce).
- [ ] Net profit and recommended network match the expected calculations in unit tests exactly.
- [ ] VWAP per band (`$1k`, `$5k`, `$10k`) correctly distinguishes `insufficientLiquidity` from `bookExhausted`.
- [ ] Order book cache (4m) + depth cache (20s) + singleflight prevents excessive requests to exchanges.
- [ ] Coverage ≥ 90% in `domain/` and `application/`.

## Out of Scope (Deferred)

- Triangular arbitrage and Spot × Futures (V2).
- Reading and displaying 7-day history and backtesting (V2).

## Open Questions

- No blocking open questions.
