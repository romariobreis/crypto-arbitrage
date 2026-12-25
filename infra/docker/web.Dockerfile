FROM node:22-alpine AS builder
ENV COREPACK_HOME=/usr/local/share/corepack
ENV NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"
RUN corepack enable \
  && corepack prepare pnpm@9.15.4 --activate \
  && chmod -R a+rX "$COREPACK_HOME"
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/domain/package.json ./packages/domain/
COPY packages/config/package.json ./packages/config/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/database/package.json ./packages/database/
COPY apps/api/package.json ./apps/api/
COPY apps/ingestion/package.json ./apps/ingestion/
COPY apps/metadata/package.json ./apps/metadata/
COPY apps/arbitrage-engine/package.json ./apps/arbitrage-engine/
COPY apps/web/package.json ./apps/web/
COPY e2e/package.json ./e2e/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  --mount=type=cache,id=pnpm-cache,target=/root/.cache/pnpm \
  pnpm config set store-dir /pnpm/store \
  && pnpm config set cache-dir /root/.cache/pnpm \
  && pnpm config set prefer-offline true \
  && pnpm config set network-concurrency 4 \
  && pnpm config set fetch-retries 5 \
  && pnpm config set fetch-retry-mintimeout 5000 \
  && pnpm config set fetch-retry-maxtimeout 60000 \
  && pnpm config set fetch-timeout 120000 \
  && pnpm install --frozen-lockfile

ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY packages ./packages
COPY apps ./apps
RUN pnpm --filter @arb/domain build \
  && pnpm --filter @arb/contracts build \
  && pnpm --filter @arb/web build

FROM caddy:2-alpine AS runtime
RUN mkdir -p /data/caddy /config/caddy && chown -R 1000:1000 /data /config
COPY --from=builder --chown=root:root /app/apps/web/dist /srv
COPY --chown=root:root infra/caddy/Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
EXPOSE 8080 8443
