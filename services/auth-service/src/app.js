import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseApp, docsRouter, finalizeApp } from '@shipstream/common';
import { httpMetricsMiddleware, metricsHandler } from '@shipstream/metrics';

const specPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'openapi.yaml');

/** Assembles the Express app from already-built dependencies. */
export function createApp({ config, logger, health, routes }) {
  const app = createBaseApp({ logger, before: [httpMetricsMiddleware(config.service)] });
  app.use(health.router());
  app.get('/metrics', metricsHandler());
  app.use(docsRouter({ specPath, title: 'auth-service' }));
  app.use(routes);
  return finalizeApp(app, logger);
}
