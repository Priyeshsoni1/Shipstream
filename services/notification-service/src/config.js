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
  PORT: z.coerce.number().int().nonnegative().default(3005),
  ...dbEnvShape,
  ...messagingEnvShape,
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  MAIL_TRANSPORT: z.enum(['ethereal', 'smtp', 'json']).default('ethereal'),
  MAIL_FROM: z.string().default('ShipStream <no-reply@shipstream.dev>'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  PUBLIC_APP_URL: z.string().default('http://localhost:8080'),
  SENDER_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  MAX_SEND_ATTEMPTS: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_ENABLED: envBool(true),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(100),
});

export function loadNotificationConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'notification-service',
    ...pickSharedConfig(e),
    mail: {
      transport: e.MAIL_TRANSPORT,
      from: e.MAIL_FROM,
      smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, user: e.SMTP_USER, pass: e.SMTP_PASS },
    },
    publicAppUrl: e.PUBLIC_APP_URL.replace(/\/$/, ''),
    senderIntervalMs: e.SENDER_INTERVAL_MS,
    maxSendAttempts: e.MAX_SEND_ATTEMPTS,
    rateLimitEnabled: e.RATE_LIMIT_ENABLED,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
  };
}
