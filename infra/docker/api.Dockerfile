FROM node:22-alpine AS base
RUN apk add --no-cache openssl libc6-compat curl \
  && corepack enable \
  && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app

FROM base AS builder
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @arb/database prisma:generate \
  && pnpm --filter @arb/domain build \
  && pnpm --filter @arb/config build \
  && pnpm --filter @arb/contracts build \
  && pnpm --filter @arb/database build \
  && pnpm --filter @arb/api build \
  && mkdir -p packages/domain/node_modules packages/config/node_modules packages/contracts/node_modules packages/database/node_modules apps/api/node_modules

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/domain/package.json ./packages/domain/
COPY --from=builder --chown=node:node /app/packages/domain/dist ./packages/domain/dist
COPY --from=builder --chown=node:node /app/packages/domain/node_modules ./packages/domain/node_modules
COPY --from=builder --chown=node:node /app/packages/config/package.json ./packages/config/
COPY --from=builder --chown=node:node /app/packages/config/dist ./packages/config/dist
COPY --from=builder --chown=node:node /app/packages/config/node_modules ./packages/config/node_modules
COPY --from=builder --chown=node:node /app/packages/contracts/package.json ./packages/contracts/
COPY --from=builder --chown=node:node /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder --chown=node:node /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=builder --chown=node:node /app/packages/database/package.json ./packages/database/
COPY --from=builder --chown=node:node /app/packages/database/dist ./packages/database/dist
COPY --from=builder --chown=node:node /app/packages/database/prisma ./packages/database/prisma
COPY --from=builder --chown=node:node /app/packages/database/node_modules ./packages/database/node_modules
COPY --from=builder --chown=node:node /app/apps/api/package.json ./apps/api/
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules

USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
