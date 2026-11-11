import { createLogger, createKnex, migrateDatabase } from '@shipstream/common';
import { loadNotificationConfig } from '../config.js';
import { dbPaths } from './paths.js';

const config = loadNotificationConfig();
const logger = createLogger({ service: `${config.service}-migrate`, level: config.logLevel });
const knex = createKnex({ databaseUrl: config.databaseUrl, schema: config.dbSchema, ...dbPaths });

try {
  await migrateDatabase(knex, { schema: config.dbSchema, seed: config.runSeeds, logger });
} catch (err) {
  logger.error({ err }, 'Migration failed');
  process.exitCode = 1;
} finally {
  await knex.destroy();
}
