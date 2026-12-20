# Spec: Web Dashboard (React + Vite SPA) — V1

Module ID: `web-dashboard`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/en/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-api-gateway.md](./SPEC-api-gateway.md)

## Objective

Build the SPA frontend (`apps/web`) in **React + Vite + TypeScript + Tailwind CSS**, faithfully reproducing the visual and functional experience of the two reference screenshots provided by the user (Spot × Spot Dashboard with 10×10 Matrix + Opportunity Detail Page), with **light/dark theme** and **internationalization (`pt-BR` and `en`)**.

## Tech Stack

- **Framework:** React 19 + Vite 6 + TypeScript 5.6+
- **Styling & UI:** Tailwind CSS v4 + accessible components (Radix UI / shadcn/ui) + `lucide-react`
- **State & Fetching:** TanStack Query v5 + native `EventSource` (with reconnection and cookie/token auth)
- **Routing:** React Router v7
- **i18n:** `i18next` + `react-i18next` (`pt-BR` and `en`)
- **Tests:** Vitest + React Testing Library + `@testing-library/user-event`

## Commands

```bash
# Run frontend in development
pnpm --filter @arb/web dev

# Production build (static output in dist/)
pnpm --filter @arb/web build

# Typecheck, lint, and tests
pnpm --filter @arb/web typecheck lint test
```

## Project Structure

```text
apps/web/src/
├── app/
│   ├── router.tsx
│   ├── providers.tsx              # QueryClient, ThemeProvider, AuthProvider, I18nProvider
│   └── layouts/AppShell.tsx       # Top bar (language, theme, exchange health, avatar/logout)
├── features/
│   ├── auth/
│   │   ├── LoginPage.tsx          # Email/password + "Continue with Google"
│   │   └── RegisterPage.tsx
│   ├── dashboard/
│   │   ├── DashboardPage.tsx
│   │   ├── components/
│   │   │   ├── KpiSummaryRow.tsx          # 5 KPI cards
│   │   │   ├── RouteMatrix10x10.tsx       # Interactive Buy × Sell matrix (90 routes)
│   │   │   ├── OpportunityFiltersBar.tsx  # Search, spreadMin, volumeMin, Common network, Favorites
│   │   │   └── OpportunitiesTable.tsx     # Live table with summarized depth and actions
│   │   └── hooks/useArbitrageStream.ts
│   └── opportunity-detail/
│       ├── OpportunityDetailPage.tsx
│       └── components/
│           ├── CompatibleNetworksCard.tsx # Active networks + RECOMMENDED badge
│           ├── ExchangeActionCards.tsx    # Buy on X / Sell on Y + "Open {Exchange}" buttons
│           ├── OrderBookPanel.tsx         # Top 8 Bids (green) and Asks (red)
│           ├── DepthSpreadTable.tsx       # Buy/Sell VWAP and Status ($1k / $5k / $10k)
│           └── NetProfitCalculator.tsx    # USDT input + presets (100..25k) + breakdown
├── shared/
│   ├── api/client.ts              # Fetch wrapper with automatic token refresh on 401
│   ├── i18n/locales/{pt-BR,en}.json
│   └── theme/useTheme.ts          # Local persistence + sync PATCH /v1/users/me/preferences
└── main.tsx
```

## Functional Requirements per Screen

1. **Global Top Bar:**
   - Contextual breadcrumb (`Dashboard / Arbitragem / SPOT × SPOT`).
   - Language selector (`BR Português` / `US English`) persisted in user preferences.
   - Theme toggle (`Dark` / `Light`) using CSS variables with no flash on initial load.
   - Exchange health indicator (popover showing which of the 10 are `healthy` / `degraded` / `down` and source `WS` vs `CCXT Fallback`).
   - User menu (name/avatar + Logout).
2. **Spot × Spot Dashboard (`/`) — faithful to Screenshot 1:**
   - Header with `Live` badge (SSE connected), last update timestamp, `USDT/BRL R$ X,XX` pill, and manual refresh button.
   - **5 KPI Cards:** Opportunities, Net Profitable, Best Spread, Total Liquidity, Active Routes (`N / 90`).
   - **Allowed Routes Matrix (10×10):** rows = Buy, columns = Sell; diagonal disabled; green dot indicates a route with an active opportunity right now; click toggles route enablement and persists via `PATCH /v1/users/me/preferences` (debounced); `Clear` and `Select all` buttons.
   - **Filters Bar:** pair search (`BTC, SOL, PEPE...`), `Min. spread` and `Min. volume` sliders, `Common network` and `Favorites` toggles.
   - **Opportunities Table:** Favorite star, Pair + `NEW` badge, Route (`Buy → Sell` with icons), Prices (`ASK → BID`), Spread (gross + `@ $1k · @ $5k · @ $10k` summary), 24h Liquidity (Buy vs Sell bar + smaller side), Compatible networks, Net / 1K USDT, Age, and Actions (View detail, Hide temporarily, Open external links).
3. **Opportunity Detail (`/opportunities/:id`) — faithful to Screenshot 2:**
   - `← Back` button, header with pair, route, prominent `Net Spread` badge, and 5 summary cards (`Buy Price`, `Sell Price`, `Effective Liquidity`, `Compatible Networks`, `Est. Profit / 1K USDT`).
   - Warning banner when `estimated === true` ("Estimated fees — private API unavailable for one of the exchanges").
   - **Compatible Networks:** list of active networks with withdrawal fee and `RECOMMENDED` highlight.
   - **`Buy on {X}` and `Sell on {Y}` cards:** ASK/BID, trading fee, withdrawal/deposit fee, minimum withdrawal, available volume, and **`Open {Exchange}`** buttons (`target="_blank" rel="noopener noreferrer"`).
   - **Order Book:** top 8 Bids and Asks levels side by side with proportional depth bars.
   - **Realizable Spread by Depth:** `$1k`, `$5k`, `$10k` table with `VWAP Buy`, `VWAP Sell`, `Effective Spread`, and `Status` (`Sufficient liquidity` / `Insufficient liquidity` / `Book truncated by exchange`).
   - **Net Profit Calculator:** numeric input + quick presets (`100`, `500`, `1k`, `5k`, `10k`, `25k`), result card (green `Viable Operation` / red `Infeasible Operation`), and full breakdown (bought quantity, trading fees, on-chain withdrawal, final net profit).

## Code Style

- All visible strings must come from `i18next` `t('...')` keys (zero hardcoded Portuguese or English strings in components).
- Critical interactive elements must have stable `data-testid` attributes for E2E tests (e.g., `matrix-cell-binance-okx`, `opportunity-row-ENS-USDT`, `calculator-input`).
- Accessibility: WCAG AA contrast in both themes (light and dark), keyboard support in the matrix and modals.

## Testing Strategy

- **Vitest + React Testing Library:**
  - `RouteMatrix10x10`: toggle cell, `Clear`, `Select all`, verify active route count update.
  - `OpportunityFiltersBar` + `OpportunitiesTable`: filter by text, minimum spread, common network, and favorites.
  - `NetProfitCalculator`: value change via input and quick presets, proper display of viable/infeasible state.
  - Theme (`dark` ↔ `light`) and language (`pt-BR` ↔ `en`) switching.
- **Minimum coverage:** ≥ 80% in `features/` hooks and components.

## Boundaries

- **Always:**
  - Ensure all i18n keys exist equally in `pt-BR.json` and `en.json`.
  - Treat `depth` as optional in the table (it may be absent outside top-N).
- **Ask first:**
  - Add heavy charting or global state libraries beyond TanStack Query.
- **Never:**
  - Store `accessToken` in `localStorage` when it can be kept in memory + `refreshToken` in an `HttpOnly` cookie.
  - Leave untranslated strings or break contrast in the light theme.

## Success Criteria

- [ ] Dashboard and Detail Page layouts faithfully reproduce the 2 reference screenshots (without the 7d history sections deferred to V2).
- [ ] 10×10 matrix lets users select/deselect pairs, persists preferences, and filters live opportunities.
- [ ] Light/dark theme and `pt-BR`/`en` language work across all pages without reload.
- [ ] Clicking an opportunity opens `/opportunities/:id` with book, VWAP, networks, working calculator, and direct redirect buttons to the exchanges.
- [ ] Unit/component test coverage ≥ 80%.

## Out of Scope (Deferred)

- "Arbitrage Statistics (last 7 days)", "Arbitrage History (7d chart)", and "View historical analysis and backtest" button from Screenshot 2 (V2).
- Spot × Futures, Funding Rates, Journal, Alerts, and AI Automation screens (V2).

## Open Questions

- No blocking open questions.
