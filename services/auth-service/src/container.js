import { createHealth, createKnex, createLogger, migrateDatabase, pingDatabase } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createApp } from './app.js';
import { dbPaths } from './db/paths.js';
import { createUserRepository } from './repositories/userRepository.js';
import { createRefreshTokenRepository } from './repositories/refreshTokenRepository.js';
import { createAuthService } from './services/authService.js';
import { createAuthController } from './controllers/authController.js';
import { createAuthRoutes } from './routes/authRoutes.js';

export { loadAuthConfig } from './config.js';

/**
 * Composition root. Used by server.js (one container per process) and by the serverless
 * gateway (all containers in one function).
 * @param {ReturnType<typeof import('./config.js').loadAuthConfig>} config
 * @param {{ redis?: import('ioredis').Redis }} [shared]
 */
export function createAuthContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const knex = createKnex({
    databaseUrl: config.databaseUrl,
    schema: config.dbSchema,
    poolMax: config.dbPoolMax,
    ...dbPaths,
  });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });

  const health = createHealth();
  health.addCheck('postgres', () => pingDatabase(knex));
  health.addCheck('redis', () => pingRedis(redis));

  const authService = createAuthService({
    knex,
    users: createUserRepository(knex),
    refreshTokens: createRefreshTokenRepository(knex),
    config,
    logger,
  });
  const routes = createAuthRoutes({ controller: createAuthController(authService), config, redis });
  const app = createApp({ config, logger, health, routes });

  return {
    name: config.service,
    config,
    logger,
    app,
    health,
    knex,
    redis,
    authService,
    migrate: (opts = {}) => migrateDatabase(knex, { schema: config.dbSchema, logger, ...opts }),
    async startBackground() {},
    async stopBackground() {},
    pump: {},
    async close() {
      if (!shared.redis) await redis.quit().catch(() => {});
      await knex.destroy();
    },
  };
}
