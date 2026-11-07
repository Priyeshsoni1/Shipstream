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
  PORT: z.coerce.number().int().nonnegative().default(3004),
  ...dbEnvShape,
  ...messagingEnvShape,
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  CARRIER_WEBHOOK_SECRET: z.string().min(16),
  WEBHOOK_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(300),
  CARRIER_NAME: z.string().default('ShipStream Express'),
  TRACKING_CACHE_ENABLED: envBool(true),
  TRACKING_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_ENABLED: envBool(true),
  TRACKING_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(100),
});

export function loadShipmentConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'shipment-service',
    ...pickSharedConfig(e),
    webhookSecret: e.CARRIER_WEBHOOK_SECRET,
    webhookMaxAgeSeconds: e.WEBHOOK_MAX_AGE_SECONDS,
    carrierName: e.CARRIER_NAME,
    trackingCacheEnabled: e.TRACKING_CACHE_ENABLED,
    trackingCacheTtlSeconds: e.TRACKING_CACHE_TTL_SECONDS,
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    trackingRateLimitPerMin: e.TRACKING_RATE_LIMIT_PER_MIN,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
  };
}
