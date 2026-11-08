import { createHealth, createKnex, createLogger, migrateDatabase, pingDatabase } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createMessagingRuntime } from '@shipstream/messaging';
import { createApp } from './app.js';
import { dbPaths } from './db/paths.js';
import { createShipmentRepository } from './repositories/shipmentRepository.js';
import { createShipmentService } from './services/shipmentService.js';
import { createShipmentHandlers } from './consumers/handlers.js';
import { createShipmentController } from './controllers/shipmentController.js';
import { createShipmentRoutes } from './routes/shipmentRoutes.js';

export { loadShipmentConfig } from './config.js';

/**
 * @param {ReturnType<typeof import('./config.js').loadShipmentConfig>} config
 * @param {{ redis?: import('ioredis').Redis, retryTiers?: { name: string, ttlMs: number }[] }} [shared]
 */
export function createShipmentContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const knex = createKnex({
    databaseUrl: config.databaseUrl,
    schema: config.dbSchema,
    poolMax: config.dbPoolMax,
    ...dbPaths,
  });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });

  const shipmentService = createShipmentService({
    knex,
    shipments: createShipmentRepository(knex),
    redis,
    config,
    logger,
  });
  const messaging = createMessagingRuntime({
    service: config.service,
    config,
    logger,
    knex,
    handlers: createShipmentHandlers({ knex, shipmentService, logger }),
    retryTiers: shared.retryTiers,
  });

  const health = createHealth();
  health.addCheck('postgres', () => pingDatabase(knex));
  health.addCheck('redis', () => pingRedis(redis));
  health.addCheck('rabbitmq', messaging.healthCheck);

  const routes = createShipmentRoutes({
    controller: createShipmentController({ shipmentService, config }),
    config,
    redis,
    adminRouter: messaging.adminRouter,
  });
  const app = createApp({ config, logger, health, routes });

  return {
    name: config.service,
    config,
    logger,
    app,
    health,
    knex,
    redis,
    messaging,
    shipmentService,
    migrate: (opts = {}) => migrateDatabase(knex, { schema: config.dbSchema, logger, ...opts }),
    startBackground: () => messaging.start(),
    stopBackground: () => messaging.stop(),
    pump: messaging.pump,
    async close() {
      if (!shared.redis) await redis.quit().catch(() => {});
      await knex.destroy();
    },
  };
}
