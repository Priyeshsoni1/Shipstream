import { createHealth, createKnex, createLogger, migrateDatabase, pingDatabase } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createMessagingRuntime } from '@shipstream/messaging';
import { createApp } from './app.js';
import { dbPaths } from './db/paths.js';
import { createOrderRepository } from './repositories/orderRepository.js';
import { createSkuCatalogRepository } from './repositories/catalogRepository.js';
import { createIdempotencyRepository } from './repositories/idempotencyRepository.js';
import { createIdempotencyService } from './services/idempotencyService.js';
import { createOrderService } from './services/orderService.js';
import { createOrderHandlers } from './consumers/handlers.js';
import { createOrderController } from './controllers/orderController.js';
import { createOrderRoutes } from './routes/orderRoutes.js';

export { loadOrderConfig } from './config.js';

/**
 * @param {ReturnType<typeof import('./config.js').loadOrderConfig>} config
 * @param {{ redis?: import('ioredis').Redis, retryTiers?: { name: string, ttlMs: number }[] }} [shared]
 */
export function createOrderContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const knex = createKnex({
    databaseUrl: config.databaseUrl,
    schema: config.dbSchema,
    poolMax: config.dbPoolMax,
    ...dbPaths,
  });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });

  const idempotency = createIdempotencyService({
    repo: createIdempotencyRepository(knex),
    ttlHours: config.idempotencyTtlHours,
  });
  const orderService = createOrderService({
    knex,
    orders: createOrderRepository(knex),
    skuCatalog: createSkuCatalogRepository(knex),
    idempotency,
    logger,
  });

  const messaging = createMessagingRuntime({
    service: config.service,
    config,
    logger,
    knex,
    handlers: createOrderHandlers({ knex, orderService, logger }),
    retryTiers: shared.retryTiers,
  });

  const health = createHealth();
  health.addCheck('postgres', () => pingDatabase(knex));
  health.addCheck('redis', () => pingRedis(redis));
  health.addCheck('rabbitmq', messaging.healthCheck);

  const routes = createOrderRoutes({
    controller: createOrderController(orderService),
    config,
    redis,
    adminRouter: messaging.adminRouter,
  });
  const app = createApp({ config, logger, health, routes });

  let purgeTimer = null;
  const purge = () =>
    idempotency.purgeExpired().catch((err) => logger.warn({ err }, 'Idempotency purge failed'));

  return {
    name: config.service,
    config,
    logger,
    app,
    health,
    knex,
    redis,
    messaging,
    orderService,
    migrate: (opts = {}) => migrateDatabase(knex, { schema: config.dbSchema, logger, ...opts }),
    async startBackground() {
      await messaging.start();
      if (!config.serverless) {
        purgeTimer = setInterval(purge, 3600_000);
        purgeTimer.unref();
      }
    },
    async stopBackground() {
      if (purgeTimer) clearInterval(purgeTimer);
      await messaging.stop();
    },
    pump: { ...messaging.pump, maintenance: purge },
    async close() {
      if (!shared.redis) await redis.quit().catch(() => {});
      await knex.destroy();
    },
  };
}
