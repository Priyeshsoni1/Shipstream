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
  PORT: z.coerce.number().int().nonnegative().default(3002),
  ...dbEnvShape,
  ...messagingEnvShape,
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  RATE_LIMIT_ENABLED: envBool(true),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(100),
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().positive().default(24),
});

export function loadOrderConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'order-service',
    ...pickSharedConfig(e),
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
    idempotencyTtlHours: e.IDEMPOTENCY_TTL_HOURS,
  };
}
