import { z } from 'zod';
import {
  commonEnvSchema,
  dbEnvShape,
  envBool,
  loadConfig,
  messagingEnvShape,
  pickSharedConfig,
} from '@shipstream/common';

const schema = commonEnvSchema.extend({
  PORT: z.coerce.number().int().nonnegative().default(3003),
  ...dbEnvShape,
  ...messagingEnvShape,
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  CATALOG_CACHE_ENABLED: envBool(true),
  CATALOG_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_ENABLED: envBool(true),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(100),
});

export function loadInventoryConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'inventory-service',
    ...pickSharedConfig(e),
    catalogCacheEnabled: e.CATALOG_CACHE_ENABLED,
    catalogCacheTtlSeconds: e.CATALOG_CACHE_TTL_SECONDS,
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
  };
}
