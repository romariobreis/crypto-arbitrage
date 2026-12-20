# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **V1 primary users:** A small group of close friends who already study and operate spot crypto arbitrage manually across multiple exchanges.
- **Future trajectory (V2+):** External subscribers in a commercial SaaS model. The V1 architecture and UX remain clean enough to evolve into multi-tenant SaaS without a rewrite.

## Product Purpose

Detect Spot × Spot arbitrage opportunities across 10 canonical exchanges (`binance`, `okx`, `bybit`, `gateio`, `coinbase`, `bitget`, `kraken`, `kucoin`, `mexc`, `cryptocom`) at low latency and compute accurate **net profit** after trading fees, real order book VWAP depth (`$1k` / `$5k` / `$10k`), and on-chain withdrawal fees across active compatible networks—supporting fast, confident manual execution via direct links to each exchange.

## Positioning

Unlike generic spread scanners that only show naive top-of-book gross spreads, this platform pairs low-latency live market ingestion (direct WebSockets + automatic REST failover) with real depth-aware VWAP calculations, verified deposit/withdraw network intersections, and conservative fallback signaling (`estimatedFees`) so operators never confuse paper spreads with executable profit.

## Operating Context

- **Primary environment:** Desktop-first live monitoring and decision workspace, with responsive layout support for mobile checks.
- **Core workflows:**
  1. Authenticate (email/password or Google OAuth2) and restore user preferences (`theme`, `locale`, `disabledRoutes`, `favoritePairs`).
  2. Monitor the live SSE stream on `/` (`DashboardPage`): scan the 5 KPI cards, toggle allowed buy × sell crossings on the 10×10 route matrix (90 directed routes), and filter opportunities by pair search, minimum net spread, minimum liquidity, common network, and favorites.
  3. Inspect `/opportunities/:id` (`OpportunityDetailPage`): review compatible networks (`RECOMMENDED`), top-8 order book bids/asks, VWAP depth spread bands, simulate custom USDT amounts (`100` to `25k` presets), and open external exchange spot trade tabs manually.
- **Languages & Themes:** Bilingual (`pt-BR` default and `en`) with 100% translation key parity, and both dark and light themes.

## Capabilities and Constraints

- **V1 In-Scope:** Spot × Spot opportunities across the 10 canonical exchanges; manual execution via external deep links; real-time SSE updates (`/v1/arbitrage/stream`); user preferences persistence; conservative fee fallback when private exchange API keys are absent.
- **V1 Explicitly Out of Scope:** Automated order execution or custody of user exchange API keys, Spot × Futures, Funding Rates, Trade Journal, AI Automation Creator, SaaS billing/plans, and 7-day historical charts/backtesting.
- **Technical & UX Constraints:**
  - Every visible string must come from `i18next` keys (`pt-BR` and `en`).
  - Access tokens stay in memory only (never `localStorage`); refresh tokens stay in `HttpOnly` cookies.
  - Critical interactive elements keep stable `data-testid` attributes for Playwright E2E tests.

## Evidence on Hand

- Product intent and module specifications: `docs/pt-BR/intent/spot-arbitrage-platform.md`, `spec/pt-BR/SPEC-web-dashboard.md`, `spec/pt-BR/SPEC-api-gateway.md` (English equivalents under `docs/en/` and `spec/en/`).
- Working implementation in `apps/web` backed by `apps/api`, `apps/ingestion`, `apps/metadata`, and `apps/arbitrage-engine`.
- Two reference UI screenshots captured in the project's planning artifacts (Dashboard 10×10 matrix + Opportunity Detail view).
- No marketing testimonials, external customer metrics, or pricing tiers exist in V1; future work must not fabricate them.

## Product Principles

1. **Net truth over vanity spreads:** Always surface executable constraints, real depth slippage, and estimated-fee warnings honestly before the operator clicks out to an exchange.
2. **Operate at speed:** Keep the live matrix, filters, and detail calculator scannable and keyboard-friendly for rapid desktop decisions.
3. **Resilient by design:** Degrade gracefully when depth is unavailable outside top-N, an exchange WS stalls, or private fee metadata falls back to conservative defaults.
4. **Zero lock-in, bilingual by default:** Maintain full `pt-BR`/`en` parity and crisp dark/light readability across every screen.

## Accessibility & Inclusion

- Target **WCAG 2.2 AA** contrast in both dark and light themes.
- Full keyboard navigation and `aria-pressed` / `aria-label` semantics on the 10×10 route matrix, filter toggles, and navigation controls.
