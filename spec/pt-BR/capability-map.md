# Capability Map: Spot × Spot Crypto Arbitrage Platform

Status: approved
Intent: [spot-arbitrage-platform.md](../../docs/pt-BR/intent/spot-arbitrage-platform.md)

| Module ID | Responsabilidade | Depende de | Spec |
|---|---|---|---|
| `foundation` | Monorepo (`pnpm` + Turborepo), contratos/tipos compartilhados de domínio, Docker Compose (Postgres, Redis), lint/typecheck | — | [SPEC-foundation.md](./SPEC-foundation.md) |
| `identity` | Usuários, autenticação JWT + Google OAuth2, refresh tokens, preferências (tema, idioma, rotas salvas, favoritos) | `foundation` | [SPEC-identity.md](./SPEC-identity.md) |
| `market-ingestion` | Conectores WebSocket diretos para as 10 exchanges, controle de staleness, failover automático via CCXT REST, publicação de ticks no Redis | `foundation` | [SPEC-market-ingestion.md](./SPEC-market-ingestion.md) |
| `exchange-metadata` | Sync periódico de redes compatíveis, status depósito/saque, taxas reais (chaves read-only + CCXT + fallback conservador) e cotação USDT/BRL | `foundation` | [SPEC-exchange-metadata.md](./SPEC-exchange-metadata.md) |
| `arbitrage-engine` | Consome ticks + metadados, calcula spreads Spot × Spot bruto/líquido, consulta order book + VWAP por faixa ($1k/$5k/$10k), publica oportunidades no Redis | `market-ingestion`, `exchange-metadata` | [SPEC-arbitrage-engine.md](./SPEC-arbitrage-engine.md) |
| `api-gateway` | API NestJS + Fastify (REST + SSE): listagem/detalhe de oportunidades, order book, calculadora de lucro líquido, saúde/staleness das exchanges, persistência Prisma/Postgres | `identity`, `arbitrage-engine` | [SPEC-api-gateway.md](./SPEC-api-gateway.md) |
| `web-dashboard` | SPA React + Vite: Login (JWT/Google), matriz interativa 10×10, tabela de oportunidades ao vivo + filtros, página de detalhe (redes, cards de compra/venda com link, order book, VWAP, calculadora), tema claro/escuro, i18n (PT-BR/EN) | `api-gateway` | [SPEC-web-dashboard.md](./SPEC-web-dashboard.md) |
| `delivery-ci` | Suíte de testes E2E (Playwright), workflow GitHub Actions (E2E automático no merge para `main`), Docker Compose de produção + Nginx/Caddy para VPS Hostinger | `web-dashboard` | [SPEC-delivery-ci.md](./SPEC-delivery-ci.md) |

## Build Order

`foundation` → (`identity`, `market-ingestion`, `exchange-metadata`) → `arbitrage-engine` → `api-gateway` → `web-dashboard` → `delivery-ci`
