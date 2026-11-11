// Knex CLI config, e.g. `npx knex --knexfile services/notification-service/src/db/knexfile.js migrate:make name`
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

export default {
  client: 'pg',
  connection: process.env.DATABASE_URL ?? 'postgres://shipstream:shipstream@localhost:5432/notifications_db',
  searchPath: [process.env.DB_SCHEMA ?? 'public'],
  migrations: { directory: path.join(dir, 'migrations'), loadExtensions: ['.js'] },
  seeds: { directory: path.join(dir, 'seeds'), loadExtensions: ['.js'] },
};
