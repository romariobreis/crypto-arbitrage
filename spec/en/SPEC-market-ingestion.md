# Spec: Market Ingestion (Direct WebSockets + CCXT Failover) — V1

Module ID: `market-ingestion`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-foundation.md](./SPEC-foundation.md)

## Objective

Build the standalone microservice `apps/ingestion` responsible for collecting Spot prices (`bid`, `ask`, `bidQty`, `askQty`, `volume24hUsd`) at **ultra-low latency** for the **10 exchanges** (`binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`), with **automatic 3-layer failover** to maintain operational continuity if individual WebSockets or APIs fail.

## Tech Stack

- **Runtime:** Node.js 22 LTS + TypeScript 5.6+
- **WebSocket:** `ws` 8.x (native direct connections)
- **REST Failover:** `ccxt` 4.x (Spot `fetchTickers`) + `undici` for direct REST
- **Messaging / Cache:** Redis 7 (`ioredis`)
- **Contracts:** `@arb/domain`, `@arb/contracts`, `@arb/config`
- **Testing:** Vitest 2.x

## Commands

```bash
# Run ingestion service in development
pnpm --filter @arb/ingestion dev

# Run in deterministic/mock mode (used in E2E)
INGESTION_MODE=mock pnpm --filter @arb/ingestion start

# Build, typecheck, lint, and tests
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
│   └── exchange-ingestion-orchestrator.ts # Manages lifecycle and staleness per exchange
├── infra/
│   ├── ws/                                # 10 direct WebSocket connectors (one per exchange)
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
│   │   └── deterministic-feed.adapter.ts  # For E2E tests (INGESTION_MODE=mock)
│   └── redis/
│       └── redis-tick-publisher.adapter.ts
└── main.ts
```

## Hybrid Collection and Failover Strategy (3 Layers)

1. **Layer 1 — Primary (`ws_direct`)**:
   - Each of the 10 exchanges has a dedicated WebSocket connector subscribing to public Spot `bookTicker` / `ticker` feeds (e.g., Binance `!bookTicker`, OKX `tickers`, Bybit `tickers`, Gate.io `spot.tickers`, Coinbase `ticker`, Bitget `tickers`, Kraken `ticker`, KuCoin `/market/ticker:all`, MEXC `spot@public.bookTicker.v3.api`, Crypto.com `ticker`).
   - Automatic reconnection with exponential backoff (`1s → 2s → 4s → 8s → 16s` max + jitter).
   - Initial `volume24hUsd` seed via public REST + refresh every **60s** for connectors whose WS feed omits 24h volume.
2. **Layer 2 — Automatic Failover (`ccxt_rest_fallback`)**:
   - A *staleness* monitor checks each exchange every **5s**.
   - If the WS is disconnected or has received no ticks for **> 15s**, the state machine activates REST polling via **CCXT** (`fetchTickers`) every **5s** for that exchange.
   - Failover switches back to `ws_direct` automatically once the WS reconnects and delivers stable ticks for **10s** consecutively.
3. **Layer 3 — Final Backup (`direct_rest_fallback`)**:
   - If CCXT fails consecutively (e.g., parsing error or API change), triggers the exchange's direct public REST endpoint.
   - If no layer delivers valid ticks within **30s**, the exchange is marked `down` in `arb:health:{exchange}` and its pairs are flagged as *stale*.

## Normalization and Redis Publishing

- **Pair scope:** Spot pairs quoted in `USDT`, `USDC`, and `USD` (with `XBT → BTC` mapping on Kraken). Canonical `BASE-QUOTE` format (e.g., `ENS-USDT`).
- **Publishing:**
  - Updates hash `arb:cache:ticks:{exchange}` (field `pair`) with the latest `NormalizedTickEvent` (JSON validated by Zod).
  - Publishes `NormalizedTickEvent` to the Pub/Sub channel `arb:ticks` for immediate consumption by `arbitrage-engine`.
  - Updates `arb:health:{exchange}` every **5s** with `{ status: 'healthy' | 'degraded' | 'down', activeSource, wsState, reconnectCount, stalenessSeconds, symbolCount, staleSymbolCount, restLatencyP50Ms, restLatencyP95Ms, updatedAt }`.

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

- WS message parsing must silently discard heartbeats/acks without throwing unhandled exceptions; invalid payloads increment an error metric without dropping the socket.

## Testing Strategy

- **Unit (Vitest):**
  - Symbol normalization for all 10 exchanges (`pair-normalizer.service.spec.ts`).
  - Parsing of real payloads (recorded JSON fixtures from each of the 10 exchanges — zero network calls in unit tests).
  - Failover state machine (`ws_direct` → >15s → `ccxt_rest_fallback` → >30s `down` → recovery after 10s stable).
- **Integration:** real publishing to Redis (`docker-compose.dev.yml`) using `INGESTION_MODE=mock`.
- **Minimum coverage:** ≥ 85% in `domain/` and `application/`.

## Boundaries

- **Always:**
  - Respect each exchange's public rate limits (especially the KuCoin token endpoint and REST fallback).
  - Validate every normalized tick with `NormalizedTickEventSchema` before publishing to Redis.
- **Ask first:**
  - Add new exchanges or new markets (e.g., Futures).
- **Never:**
  - Use private credentials in `apps/ingestion` (public market feeds only).
  - Propagate exceptions from one connector to bring down the other 9 exchanges.

## Success Criteria

- [ ] All 10 direct WS connectors connect, normalize pairs, and publish `NormalizedTickEvent` in `< 200ms` after receiving a tick.
- [ ] Simulating a WS drop on one exchange triggers `ccxt_rest_fallback` in ≤ 16s and keeps the feed active; restoring the WS returns automatically to `ws_direct`.
- [ ] Health metrics in `arb:health:{exchange}` accurately reflect `healthy`, `degraded` (>15s), and `down` (>30s).
- [ ] Unit tests cover fixtures for all 10 exchanges and the failover state machine with coverage ≥ 85%.

## Out of Scope (Deferred)

- Futures/perpetual markets and funding rates (V2).
- Full order book collection via WS streaming (order book is fetched on demand with caching in `arbitrage-engine`).

## Open Questions

- No blocking items.
