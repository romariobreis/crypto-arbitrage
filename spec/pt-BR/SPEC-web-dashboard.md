# Spec: Web Dashboard (React + Vite SPA) — V1

Module ID: `web-dashboard`
Capability Map: [capability-map.md](./capability-map.md)
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)
Depends on: [SPEC-api-gateway.md](./SPEC-api-gateway.md)

## Objective

Construir o frontend SPA (`apps/web`) em **React + Vite + TypeScript + Tailwind CSS**, reproduzindo com fidelidade a experiência visual e funcional dos dois prints de referência enviados pelo usuário (Dashboard Spot × Spot com Matriz 10×10 + Página de Detalhe da Oportunidade), com **tema claro/escuro** e **internacionalização (`pt-BR` e `en`)**.

## Tech Stack

- **Framework:** React 19 + Vite 6 + TypeScript 5.6+
- **Estilização & UI:** Tailwind CSS v4 + componentes acessíveis (Radix UI / shadcn/ui) + `lucide-react`
- **Estado & Fetching:** TanStack Query v5 + `EventSource` nativo (com reconexão e auth via cookie/token)
- **Roteamento:** React Router v7
- **i18n:** `i18next` + `react-i18next` (`pt-BR` e `en`)
- **Testes:** Vitest + React Testing Library + `@testing-library/user-event`

## Commands

```bash
# Rodar frontend em desenvolvimento
pnpm --filter @arb/web dev

# Build de produção (estático em dist/)
pnpm --filter @arb/web build

# Typecheck, lint e testes
pnpm --filter @arb/web typecheck lint test
```

## Project Structure

```text
apps/web/src/
├── app/
│   ├── router.tsx
│   ├── providers.tsx              # QueryClient, ThemeProvider, AuthProvider, I18nProvider
│   └── layouts/AppShell.tsx       # Top bar (idioma, tema, saúde exchanges, avatar/logout)
├── features/
│   ├── auth/
│   │   ├── LoginPage.tsx          # Email/senha + "Continuar com Google"
│   │   └── RegisterPage.tsx
│   ├── dashboard/
│   │   ├── DashboardPage.tsx
│   │   ├── components/
│   │   │   ├── KpiSummaryRow.tsx          # 5 cards KPI
│   │   │   ├── RouteMatrix10x10.tsx       # Matriz interativa Compra × Venda (90 rotas)
│   │   │   ├── OpportunityFiltersBar.tsx  # Busca, spreadMin, volumeMin, Rede comum, Favoritos
│   │   │   └── OpportunitiesTable.tsx     # Tabela ao vivo com depth resumido e ações
│   │   └── hooks/useArbitrageStream.ts
│   └── opportunity-detail/
│       ├── OpportunityDetailPage.tsx
│       └── components/
│           ├── CompatibleNetworksCard.tsx # Redes ativas + badge RECOMENDADA
│           ├── ExchangeActionCards.tsx    # Comprar em X / Vender em Y + botões "Abrir {Exchange}"
│           ├── OrderBookPanel.tsx         # Top 8 Bids (verde) e Asks (vermelho)
│           ├── DepthSpreadTable.tsx       # VWAP Compra/Venda e Status ($1k / $5k / $10k)
│           └── NetProfitCalculator.tsx    # Input USDT + atalhos (100..25k) + breakdown
├── shared/
│   ├── api/client.ts              # Fetch wrapper com refresh token automático em 401
│   ├── i18n/locales/{pt-BR,en}.json
│   └── theme/useTheme.ts          # Persistência local + sync PATCH /v1/users/me/preferences
└── main.tsx
```

## Requisitos Funcionais por Tela

1. **Top Bar Global:**
   - Breadcrumb contextual (`Dashboard / Arbitragem / SPOT × SPOT`).
   - Seletor de idioma (`BR Português` / `US English`) persistindo nas preferências do usuário.
   - Toggle de tema (`Escuro` / `Claro`) usando CSS variables sem flash na carga inicial.
   - Indicador de saúde das exchanges (popover mostrando quais das 10 estão `healthy` / `degraded` / `down` e fonte `WS` vs `CCXT Fallback`).
   - Menu do usuário (nome/avatar + Logout).
2. **Dashboard Spot × Spot (`/`) — fiel ao Print 1:**
   - Header com badge `Ao vivo` (SSE conectado), horário da última atualização, pill `USDT/BRL R$ X,XX` e botão de atualização manual.
   - **5 KPI Cards:** Oportunidades, Lucrativas Líq., Melhor Spread, Liquidez Total, Rotas Ativas (`N / 90`).
   - **Matriz de Rotas Permitidas (10×10):** linhas = Compra, colunas = Venda; diagonal desabilitada; ponto verde indica rota com oportunidade ativa no momento; clique alterna habilitação da rota e persiste via `PATCH /v1/users/me/preferences` (debounced); botões `Limpar` e `Selecionar todos`.
   - **Barra de Filtros:** busca por par (`BTC, SOL, PEPE...`), sliders `Spread mín.` e `Volume mín.`, toggles `Rede comum` e `Favoritos`.
   - **Tabela de Oportunidades:** Estrela de favorito, Par + badge `NOVO`, Rota (`Buy → Sell` com ícones), Preços (`ASK → BID`), Spread (bruto + resumo `@ $1k · @ $5k · @ $10k`), Liquidez 24h (barra Buy vs Sell + menor lado), Redes compatíveis, Líq. / 1K USDT, Idade e Ações (Ver detalhe, Ocultar temporariamente, Abrir links externos).
3. **Detalhe da Oportunidade (`/opportunities/:id`) — fiel ao Print 2:**
   - Botão `← Voltar`, header com par, rota, badge destacado de `Spread Líquido` e 5 cards resumo (`Preço de Compra`, `Preço de Venda`, `Liquidez Efetiva`, `Redes Compatíveis`, `Lucro Est. / 1K USDT`).
   - Banner de alerta quando `estimated === true` ("Taxas estimadas — API privada indisponível para uma das exchanges").
   - **Redes Compatíveis:** lista de redes ativas com taxa de saque e destaque `RECOMENDADA`.
   - **Cards `Comprar em {X}` e `Vender em {Y}`:** ASK/BID, taxa de trade, taxa de saque/depósito, saque mínimo, volume disponível e botões **`Abrir {Exchange}`** (`target="_blank" rel="noopener noreferrer"`).
   - **Book de Ordens:** top 8 níveis de Bids e Asks lado a lado com barras proporcionais de profundidade.
   - **Spread Realizável por Profundidade:** tabela `$1k`, `$5k`, `$10k` com `VWAP Compra`, `VWAP Venda`, `Spread Efetivo` e `Status` (`Liquidez suficiente` / `Liquidez insuficiente` / `Book truncado pela exchange`).
   - **Calculadora de Lucro Líquido:** input numérico + botões rápidos (`100`, `500`, `1k`, `5k`, `10k`, `25k`), cartão de resultado (`Operação Viável` verde / `Operação Inviável` vermelho) e breakdown completo (quantidade comprada, taxas de trade, saque on-chain, lucro líquido final).

## Code Style

- Todos os textos visíveis devem vir de chaves `t('...')` do `i18next` (zero strings hardcoded em português ou inglês nos componentes).
- Elementos interativos críticos devem possuir `data-testid` estáveis para os testes E2E (ex.: `matrix-cell-binance-okx`, `opportunity-row-ENS-USDT`, `calculator-input`).
- Acessibilidade: contraste WCAG AA em ambos os temas (claro e escuro), suporte a teclado na matriz e modais.

## Testing Strategy

- **Vitest + React Testing Library:**
  - `RouteMatrix10x10`: alternar célula, `Limpar`, `Selecionar todos`, verificar atualização de rotas ativas.
  - `OpportunityFiltersBar` + `OpportunitiesTable`: filtro por texto, spread mínimo, rede comum e favoritos.
  - `NetProfitCalculator`: mudança de valor via input e botões rápidos, exibição correta de viável/inviável.
  - Troca de tema (`dark` ↔ `light`) e idioma (`pt-BR` ↔ `en`).
- **Cobertura mínima:** ≥ 80% nos hooks e componentes de `features/`.

## Boundaries

- **Always:**
  - Garantir que todas as chaves i18n existam igualmente em `pt-BR.json` e `en.json`.
  - Tratar `depth` como opcional na tabela (pode não estar presente fora do top-N).
- **Ask first:**
  - Adicionar bibliotecas pesadas de gráficos ou estado global além de TanStack Query.
- **Never:**
  - Guardar `accessToken` em `localStorage` se puder mantê-lo em memória + `refreshToken` em cookie `HttpOnly`.
  - Deixar textos sem tradução ou quebrar o contraste no tema claro.

## Success Criteria

- [ ] Layout do Dashboard e da Página de Detalhe reproduzem fielmente os 2 prints de referência (sem as seções de histórico 7d diferidas para V2).
- [ ] Matriz 10×10 permite selecionar/deselecionar cruzamentos, persiste preferências e filtra oportunidades ao vivo.
- [ ] Tema claro/escuro e idioma `pt-BR`/`en` funcionam em todas as páginas sem reload.
- [ ] Clique em uma oportunidade abre `/opportunities/:id` com book, VWAP, redes, calculadora funcional e botões de redirecionamento direto para as exchanges.
- [ ] Cobertura de testes unitários/componente ≥ 80%.

## Out of Scope (Deferred)

- Seções "Estatísticas de Arbitragem (últimos 7 dias)", "Histórico de Arbitragem (gráfico 7d)" e botão "Ver análise histórica e backtest" do Print 2 (V2).
- Telas de Spot × Futuros, Funding Rates, Journal, Alertas e Automações com IA (V2).

## Open Questions

- Nenhuma pendência bloqueante.
