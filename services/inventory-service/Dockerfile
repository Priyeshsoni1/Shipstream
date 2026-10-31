# syntax=docker/dockerfile:1.7
# Build from the repo root:  docker build -f services/inventory-service/Dockerfile .
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY services ./services
COPY serverless/package.json ./serverless/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci --omit=dev --workspace=services/inventory-service --include-workspace-root=false --ignore-scripts

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node packages ./packages
COPY --chown=node:node services/inventory-service ./services/inventory-service
WORKDIR /app/services/inventory-service
USER node
EXPOSE 3003
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3003/health/live || exit 1
CMD ["sh", "-c", "node src/db/migrate.js && exec node src/server.js"]
