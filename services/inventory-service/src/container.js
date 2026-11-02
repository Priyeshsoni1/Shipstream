import { createHealth, createKnex, createLogger, migrateDatabase, pingDatabase } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createMessagingRuntime } from '@shipstream/messaging';
import { createApp } from './app.js';
import { dbPaths } from './db/paths.js';
import { createCatalogRepository } from './repositories/catalogRepository.js';
import { createStockRepository } from './repositories/stockRepository.js';
import { createReservationRepository } from './repositories/reservationRepository.js';
import { createCatalogService } from './services/catalogService.js';
import { createReservationService } from './services/reservationService.js';
import { createInventoryHandlers } from './consumers/handlers.js';
import { createInventoryController } from './controllers/inventoryController.js';
import { createInventoryRoutes } from './routes/inventoryRoutes.js';

export { loadInventoryConfig } from './config.js';

/**
 * @param {ReturnType<typeof import('./config.js').loadInventoryConfig>} config
 * @param {{ redis?: import('ioredis').Redis, retryTiers?: { name: string, ttlMs: number }[] }} [shared]
 */
export function createInventoryContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const knex = createKnex({
    databaseUrl: config.databaseUrl,
    schema: config.dbSchema,
    poolMax: config.dbPoolMax,
    ...dbPaths,
  });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });

  const catalog = createCatalogRepository(knex);
  const stock = createStockRepository(knex);
  const reservations = createReservationRepository(knex);
  const catalogService = createCatalogService({ knex, catalog, stock, redis, config });
  const reservationService = createReservationService({ stock, reservations, logger });

  const messaging = createMessagingRuntime({
    service: config.service,
    config,
    logger,
    knex,
    handlers: createInventoryHandlers({ knex, reservationService, redis, logger }),
    retryTiers: shared.retryTiers,
  });

  const health = createHealth();
  health.addCheck('postgres', () => pingDatabase(knex));
  health.addCheck('redis', () => pingRedis(redis));
  health.addCheck('rabbitmq', messaging.healthCheck);

  const routes = createInventoryRoutes({
    controller: createInventoryController({ catalogService, reservationService }),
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
    catalogService,
    reservationService,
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
