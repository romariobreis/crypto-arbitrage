FROM node:22-alpine AS builder
RUN corepack enable \
  && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app

ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @arb/domain build \
  && pnpm --filter @arb/contracts build \
  && pnpm --filter @arb/web build

FROM caddy:2-alpine AS runtime
COPY --from=builder /app/apps/web/dist /srv
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80 443
