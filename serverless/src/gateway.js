import express from 'express';
import { createLogger, correlationIdMiddleware } from '@shipstream/common';
import { createRedis, byIp, rateLimit } from '@shipstream/cache';
import { metricsHandler } from '@shipstream/metrics';
import { createAuthContainer, loadAuthConfig } from '@shipstream/auth-service';
import { createInventoryContainer, loadInventoryConfig } from '@shipstream/inventory-service';
import { createOrderContainer, loadOrderConfig } from '@shipstream/order-service';
import { createShipmentContainer, loadShipmentConfig } from '@shipstream/shipment-service';
import { createNotificationContainer, loadNotificationConfig } from '@shipstream/notification-service';
import { createSimulatorContainer, loadSimulatorConfig } from '@shipstream/carrier-simulator';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Builds every service container in one process and mounts them under the same /api/<service>
 * prefixes Nginx uses, so the frontend and API clients can't tell the difference.
 *
 *  mode 'serverless' → no background loops; a "pump" drains outboxes, pulls queues (basic.get)
 *                      and ticks the carrier simulator on demand (Vercel)
 *  mode 'monolith'   → long-running consumers/relays in one process (local dev without Docker)
 *
 * Each service still owns its own schema, outbox, queues and DLQs; nothing is shared except the
 * physical Postgres/Redis/RabbitMQ servers.
 *
 * @param {{ env?: Record<string, string | undefined>, mode?: 'serverless' | 'monolith' }} [options]
 */
export function createGateway({ env = process.env, mode = 'serverless' } = {}) {
  const logger = createLogger({ service: 'gateway', level: env.LOG_LEVEL ?? 'info' });
  const serverless = mode === 'serverless';

  const svcEnv = (schema) => ({
    ...env,
    SERVERLESS: String(serverless),
    PORT: '0',
    DATABASE_URL: env[`${schema.toUpperCase()}_DATABASE_URL`] ?? env.DATABASE_URL,
    DB_SCHEMA:
      env[`${schema.toUpperCase()}_DB_SCHEMA`] ??
      (env[`${schema.toUpperCase()}_DATABASE_URL`] ? 'public' : schema),
    DB_POOL_MAX: env.DB_POOL_MAX ?? (serverless ? '2' : '5'),
  });

  const redis = createRedis(env.REDIS_URL, { logger, name: 'gateway' });
  const shared = { redis };

  const auth = createAuthContainer(loadAuthConfig(svcEnv('auth')), shared);
  const inventory = createInventoryContainer(loadInventoryConfig(svcEnv('inventory')), shared);
  const orders = createOrderContainer(loadOrderConfig(svcEnv('orders')), shared);
  const shipments = createShipmentContainer(loadShipmentConfig(svcEnv('shipments')), shared);
  const notifications = createNotificationContainer(loadNotificationConfig(svcEnv('notifications')), shared);

  // The simulator talks to shipment-service over real HTTP + HMAC. In one process we expose the
  // shipment app on an ephemeral loopback port so the webhook path is exactly the production one.
  let loopback = null;
  const webhookUrl = async () => {
    if (!loopback) {
      loopback = new Promise((resolve) => {
        const server = shipments.app.listen(0, '127.0.0.1', () =>
          resolve({ server, port: server.address().port }),
        );
      });
    }
    const { port } = await loopback;
    return `http://127.0.0.1:${port}/webhooks/carrier`;
  };
  const simulator = createSimulatorContainer(
    loadSimulatorConfig({ ...env, SERVERLESS: String(serverless), PORT: '0' }),
    {
      ...shared,
      webhookUrl,
    },
  );

  const containers = [auth, inventory, orders, shipments, notifications, simulator];

  // ---------------- pump (serverless work loop) ----------------
  let pumping = null;
  async function pumpOnce() {
    let work = 0;
    for (const c of containers) {
      if (!c.pump.relayBatch) continue;
      try {
        work += await c.pump.relayBatch();
      } catch (err) {
        logger.warn({ service: c.name, err: { message: err.message } }, 'Pump relay failed');
      }
    }
    for (const c of containers) {
      if (!c.pump.pullBatch) continue;
      try {
        const r = await c.pump.pullBatch(25);
        work += r.success + r.retry + r.dlq;
      } catch (err) {
        logger.warn({ service: c.name, err: { message: err.message } }, 'Pump pull failed');
      }
    }
    for (const c of containers) {
      if (!c.pump.maintenance) continue;
      try {
        const r = await c.pump.maintenance();
        if (r && typeof r === 'object') work += (r.advanced ?? 0) + (r.final ?? 0) + (r.sent ?? 0);
      } catch (err) {
        logger.warn({ service: c.name, err: { message: err.message } }, 'Pump maintenance failed');
      }
    }
    return work;
  }

  /** Runs pump rounds until the system is idle twice in a row or the time budget runs out. */
  function pump({ budgetMs = 8000 } = {}) {
    if (pumping) return pumping;
    pumping = (async () => {
      const started = Date.now();
      let rounds = 0;
      let work = 0;
      let idle = 0;
      while (Date.now() - started < budgetMs) {
        const w = await pumpOnce();
        rounds += 1;
        work += w;
        idle = w === 0 ? idle + 1 : 0;
        if (idle >= 2) break;
        if (w === 0) await sleep(250);
      }
      return { rounds, work, ms: Date.now() - started };
    })().finally(() => {
      pumping = null;
    });
    return pumping;
  }

  // ---------------- HTTP ----------------
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.use('/api/auth', auth.app);
  app.use('/api/inventory', inventory.app);
  app.use('/api/orders', orders.app);
  app.use('/api/shipments', shipments.app);
  app.use('/api/notifications', notifications.app);
  app.use('/api/simulator', simulator.app);

  const system = express.Router();
  system.use(correlationIdMiddleware());
  system.post(
    '/pump',
    rateLimit({
      redis,
      name: 'pump',
      service: 'gateway',
      windowMs: 60_000,
      max: 60,
      keyGenerator: byIp,
      enabled: true,
    }),
    async (_req, res) => res.json(await pump({ budgetMs: 6000 })),
  );
  system.get('/status', async (_req, res) => {
    const services = {};
    await Promise.all(
      containers.map(async (c) => {
        services[c.name] = await c.health.runChecks();
      }),
    );
    const ok = Object.values(services).every((s) => s.ok);
    res.status(ok ? 200 : 503).json({ mode, ok, services });
  });
  system.get('/metrics', metricsHandler());
  system.use((err, _req, res, _next) => {
    logger.error({ err }, 'System route failed');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
  });
  app.use('/api/system', system);

  return {
    app,
    containers,
    pump,
    logger,
    async migrateAll({ seed = false } = {}) {
      for (const c of containers) await c.migrate({ seed });
    },
    async startBackground() {
      for (const c of containers) await c.startBackground();
    },
    async close() {
      for (const c of containers) await c.stopBackground().catch(() => {});
      for (const c of containers) await c.close().catch(() => {});
      if (loopback) (await loopback).server.close();
      await redis.quit().catch(() => {});
    },
  };
}
