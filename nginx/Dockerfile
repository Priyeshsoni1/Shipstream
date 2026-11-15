# Edge: builds the React app and serves it with the API routing config.
# Build from repo root:  docker build -f nginx/Dockerfile .
FROM node:22-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web ./apps/web
COPY packages ./packages
COPY services ./services
COPY serverless/package.json ./serverless/package.json
RUN npm ci --workspace=@shipstream/web --include-workspace-root=false --ignore-scripts && npm run build -w @shipstream/web

FROM nginx:1.27-alpine
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=web /app/apps/web/dist /usr/share/nginx/html
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
