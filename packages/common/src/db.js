import knexFactory from 'knex';
import pg from 'pg';

// Return BIGINT counts as numbers (safe for our volumes). NUMERIC money stays a string.
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * Creates a Knex instance. `schema` lets several services share one physical database
 * (e.g. a single free Neon database on Vercel) while keeping logical isolation:
 * each service only ever sees its own schema.
 * @param {{ databaseUrl: string, schema?: string, poolMax?: number, migrationsDir?: string, seedsDir?: string }} options
 */
export function createKnex({ databaseUrl, schema = 'public', poolMax = 10, migrationsDir, seedsDir }) {
  return knexFactory({
    client: 'pg',
    connection: { connectionString: databaseUrl, application_name: `shipstream-${schema}` },
    searchPath: [schema],
    pool: { min: 0, max: poolMax, idleTimeoutMillis: 10000 },
    migrations: migrationsDir
      ? {
          directory: migrationsDir,
          schemaName: schema,
          tableName: 'knex_migrations',
          loadExtensions: ['.js'],
        }
      : undefined,
    seeds: seedsDir ? { directory: seedsDir, loadExtensions: ['.js'] } : undefined,
  });
}

/**
 * Ensures the schema exists, runs migrations and (optionally) seeds.
 * @param {import('knex').Knex} knex
 * @param {{ schema?: string, seed?: boolean, logger?: { info: Function } }} [options]
 */
export async function migrateDatabase(knex, { schema = 'public', seed = false, logger } = {}) {
  await knex.raw('CREATE SCHEMA IF NOT EXISTS ??', [schema]);
  const [batch, applied] = await knex.migrate.latest();
  logger?.info({ batch, applied }, 'Migrations complete');
  if (seed) {
    const [files] = await knex.seed.run();
    logger?.info({ files }, 'Seeds complete');
  }
}

/** Health check helper. @param {import('knex').Knex} knex */
export const pingDatabase = (knex) => knex.raw('select 1');
