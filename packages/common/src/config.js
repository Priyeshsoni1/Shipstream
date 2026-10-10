import { z } from 'zod';

/** Boolean env parser that understands "true"/"false"/"1"/"0". */
export const envBool = (defaultValue) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === '') return defaultValue;
      if (typeof v === 'boolean') return v;
      return ['true', '1', 'yes', 'on'].includes(v.toLowerCase());
    });

/** Env vars shared by every service. */
export const commonEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

/**
 * Parses and validates env with a Zod schema; fails fast with a readable message.
 * @template {import('zod').ZodTypeAny} S
 * @param {S} schema
 * @param {Record<string, string | undefined>} [env]
 * @returns {import('zod').infer<S>}
 */
export function loadConfig(schema, env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

/** Postgres env shared by services that own a database. */
export const dbEnvShape = {
  DATABASE_URL: z.string().min(1),
  DB_SCHEMA: z.string().default('public'),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  RUN_SEEDS: envBool(false),
};

/** RabbitMQ / outbox env shared by event-driven services. */
export const messagingEnvShape = {
  RABBITMQ_URL: z.string().min(1),
  CONSUMER_PREFETCH: z.coerce.number().int().positive().default(10),
  OUTBOX_INTERVAL_MS: z.coerce.number().int().positive().default(500),
  // Serverless mode: no background loops; work is driven by the gateway "pump".
  SERVERLESS: envBool(false),
};

/** Pulls the shared fields out of a parsed env object. */
export function pickSharedConfig(e) {
  return {
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    dbSchema: e.DB_SCHEMA,
    dbPoolMax: e.DB_POOL_MAX,
    runSeeds: e.RUN_SEEDS,
    rabbitmqUrl: e.RABBITMQ_URL,
    prefetch: e.CONSUMER_PREFETCH,
    outboxIntervalMs: e.OUTBOX_INTERVAL_MS,
    serverless: e.SERVERLESS,
    redisUrl: e.REDIS_URL,
    jwtSecret: e.JWT_ACCESS_SECRET,
  };
}
