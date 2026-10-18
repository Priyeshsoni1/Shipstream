import { z } from 'zod';
import { commonEnvSchema, envBool, loadConfig } from '@shipstream/common';

const schema = commonEnvSchema.extend({
  PORT: z.coerce.number().int().nonnegative().default(3001),
  DATABASE_URL: z.string().min(1),
  DB_SCHEMA: z.string().default('public'),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
  RATE_LIMIT_ENABLED: envBool(true),
  LOGIN_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(20),
  RUN_SEEDS: envBool(false),
});

/** @param {Record<string, string | undefined>} [env] */
export function loadAuthConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'auth-service',
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    dbSchema: e.DB_SCHEMA,
    dbPoolMax: e.DB_POOL_MAX,
    redisUrl: e.REDIS_URL,
    jwtSecret: e.JWT_ACCESS_SECRET,
    accessTokenTtl: e.ACCESS_TOKEN_TTL,
    refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
    bcryptRounds: e.BCRYPT_ROUNDS,
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    loginRateLimitPerMin: e.LOGIN_RATE_LIMIT_PER_MIN,
    runSeeds: e.RUN_SEEDS,
  };
}
