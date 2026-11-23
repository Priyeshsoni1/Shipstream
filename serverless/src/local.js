// Local "modular monolith" mode: every service + background workers in one Node process.
// Handy on machines without Docker:  npm run dev:monolith   (needs Postgres, Redis, RabbitMQ)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createGateway } from './gateway.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const gateway = createGateway({ mode: 'monolith' });
await gateway.migrateAll({ seed: process.env.SEED_DEMO_DATA !== 'false' });
await gateway.startBackground();

const app = express();
app.use(gateway.app);
const dist = path.join(root, 'apps/web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const port = Number(process.env.GATEWAY_PORT ?? 8080);
const server = app.listen(port, () =>
  gateway.logger.info({ port }, `ShipStream monolith on http://localhost:${port}`),
);

const stop = async () => {
  server.close();
  await gateway.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
