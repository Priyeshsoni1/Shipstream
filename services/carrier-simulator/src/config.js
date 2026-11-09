import { z } from 'zod';
import { commonEnvSchema, envBool, loadConfig } from '@shipstream/common';

const pct = z.coerce.number().min(0).max(100);

const schema = commonEnvSchema.extend({
  PORT: z.coerce.number().int().nonnegative().default(3006),
  RABBITMQ_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  CONSUMER_PREFETCH: z.coerce.number().int().positive().default(10),
  SERVERLESS: envBool(false),
  CARRIER_WEBHOOK_URL: z.string().default('http://localhost:3004/webhooks/carrier'),
  CARRIER_WEBHOOK_SECRET: z.string().min(16),
  SIM_STEP_MS: z.coerce.number().int().positive().default(5000),
  SIM_TICK_MS: z.coerce.number().int().positive().default(1000),
  SIM_FAILED_ATTEMPT_PCT: pct.default(15),
  SIM_RTO_PCT: pct.default(35),
  SIM_DUPLICATE_PCT: pct.default(10),
});

export function loadSimulatorConfig(env = process.env) {
  const e = loadConfig(schema, env);
  return {
    service: 'carrier-simulator',
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    port: e.PORT,
    rabbitmqUrl: e.RABBITMQ_URL,
    redisUrl: e.REDIS_URL,
    prefetch: e.CONSUMER_PREFETCH,
    serverless: e.SERVERLESS,
    outboxIntervalMs: 1000,
    webhookUrl: e.CARRIER_WEBHOOK_URL,
    webhookSecret: e.CARRIER_WEBHOOK_SECRET,
    stepMs: e.SIM_STEP_MS,
    tickMs: e.SIM_TICK_MS,
    failedAttemptPct: e.SIM_FAILED_ATTEMPT_PCT,
    rtoPct: e.SIM_RTO_PCT,
    duplicatePct: e.SIM_DUPLICATE_PCT,
  };
}
