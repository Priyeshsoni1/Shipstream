import { createHealth, createKnex, createLogger, migrateDatabase, pingDatabase } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createMessagingRuntime } from '@shipstream/messaging';
import { createApp } from './app.js';
import { dbPaths } from './db/paths.js';
import { createNotificationRepository } from './repositories/notificationRepository.js';
import { createNotificationService } from './services/notificationService.js';
import { createMailer } from './services/mailer.js';
import { createNotificationHandlers } from './consumers/handlers.js';
import { createNotificationRoutes } from './routes/notificationRoutes.js';

export { loadNotificationConfig } from './config.js';

/**
 * @param {ReturnType<typeof import('./config.js').loadNotificationConfig>} config
 * @param {{ redis?: import('ioredis').Redis, retryTiers?: { name: string, ttlMs: number }[], mailer?: object }} [shared]
 */
export function createNotificationContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const knex = createKnex({
    databaseUrl: config.databaseUrl,
    schema: config.dbSchema,
    poolMax: config.dbPoolMax,
    ...dbPaths,
  });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });
  const mailer = shared.mailer ?? createMailer(config.mail, logger);

  const notificationService = createNotificationService({
    knex,
    notifications: createNotificationRepository(knex),
    mailer,
    config,
    logger,
  });
  const messaging = createMessagingRuntime({
    service: config.service,
    config,
    logger,
    knex,
    publishes: false,
    handlers: createNotificationHandlers({ knex, notificationService, logger }),
    retryTiers: shared.retryTiers,
  });

  const health = createHealth();
  health.addCheck('postgres', () => pingDatabase(knex));
  health.addCheck('redis', () => pingRedis(redis));
  health.addCheck('rabbitmq', messaging.healthCheck);

  const routes = createNotificationRoutes({
    notificationService,
    config,
    redis,
    adminRouter: messaging.adminRouter,
  });
  const app = createApp({ config, logger, health, routes });

  let senderTimer = null;
  let sending = Promise.resolve();
  const sendLoop = async () => {
    try {
      const { sent } = await notificationService.sendDue();
      if (sent) logger.info({ sent }, 'Notifications sent');
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'Sender tick failed');
    }
  };

  return {
    name: config.service,
    config,
    logger,
    app,
    health,
    knex,
    redis,
    messaging,
    notificationService,
    migrate: (opts = {}) => migrateDatabase(knex, { schema: config.dbSchema, logger, ...opts }),
    async startBackground() {
      await messaging.start();
      if (!config.serverless) {
        senderTimer = setInterval(() => {
          sending = sendLoop();
        }, config.senderIntervalMs);
        senderTimer.unref();
      }
    },
    async stopBackground() {
      if (senderTimer) clearInterval(senderTimer);
      await messaging.stop();
      await sending;
    },
    pump: { ...messaging.pump, maintenance: () => notificationService.sendDue(10) },
    async close() {
      if (!shared.redis) await redis.quit().catch(() => {});
      await knex.destroy();
    },
  };
}
