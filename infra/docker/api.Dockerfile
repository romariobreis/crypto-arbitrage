FROM node:22-alpine AS base
ENV COREPACK_HOME=/usr/local/share/corepack
RUN apk add --no-cache openssl libc6-compat curl \
  && corepack enable \
  && corepack prepare pnpm@9.15.4 --activate \
  && chmod -R a+rX "$COREPACK_HOME"
WORKDIR /app

FROM base AS builder
ENV NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"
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

COPY packages ./packages
COPY apps ./apps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  --mount=type=cache,id=pnpm-cache,target=/root/.cache/pnpm \
  pnpm --filter @arb/domain build \
  && pnpm --filter @arb/config build \
  && pnpm --filter @arb/contracts build \
  && pnpm --filter @arb/database build \
  && pnpm --filter @arb/api build \
  && pnpm --filter @arb/api --prod deploy /deployed-api \
  && pnpm --filter @arb/database --prod deploy /deployed-db \
  && PRISMA_GEN_DIR=$(find /app/node_modules/.pnpm -maxdepth 4 -type d -name ".prisma" | head -n1) \
  && test -n "$PRISMA_GEN_DIR" \
  && TARGETS=$(find /deployed-api/node_modules/.pnpm /deployed-db/node_modules/.pnpm -maxdepth 2 -type d -name "@prisma+client@*") \
  && test -n "$TARGETS" \
  && for target in $TARGETS; do rm -rf "$target/node_modules/.prisma" && cp -r "$PRISMA_GEN_DIR" "$target/node_modules/.prisma"; done

FROM base AS runtime
ENV NODE_ENV=production \
  HOME=/tmp \
  XDG_CACHE_HOME=/tmp/.cache \
  XDG_CONFIG_HOME=/tmp/.config \
  XDG_DATA_HOME=/tmp/.local/share \
  XDG_STATE_HOME=/tmp/.local/state \
  CHECKPOINT_DISABLE=1
RUN printf '{"name":"crypto-arbitrage","private":true,"packageManager":"pnpm@9.15.4"}\n' > /app/package.json \
  && printf "packages:\n  - 'apps/api'\n  - 'packages/database'\n" > /app/pnpm-workspace.yaml
COPY --from=builder --chown=root:root /deployed-api /app/apps/api
COPY --from=builder --chown=root:root /deployed-db /app/packages/database

USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
