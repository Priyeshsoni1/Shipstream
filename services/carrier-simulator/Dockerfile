# syntax=docker/dockerfile:1.7
# Build from the repo root:  docker build -f services/carrier-simulator/Dockerfile .
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY services ./services
COPY serverless/package.json ./serverless/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci --omit=dev --workspace=services/carrier-simulator --include-workspace-root=false --ignore-scripts

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node packages ./packages
COPY --chown=node:node services/carrier-simulator ./services/carrier-simulator
WORKDIR /app/services/carrier-simulator
USER node
EXPOSE 3006
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3006/health/live || exit 1
CMD ["node", "src/server.js"]
