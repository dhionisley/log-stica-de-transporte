# Multi-stage production image for Transport Platform API + Migration Runner
FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --filter @transport/api... --frozen-lockfile

COPY apps/api apps/api
COPY infrastructure/migrations infrastructure/migrations
RUN pnpm --filter @transport/api build
RUN pnpm --filter @transport/api --prod deploy --legacy /prod/api

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV MIGRATIONS_DIR=/app/infrastructure/migrations

COPY --from=builder --chown=node:node /prod/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=node:node /prod/api/package.json ./apps/api/package.json
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/infrastructure/migrations ./infrastructure/migrations

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/internal/api/v1/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/main.js"]
