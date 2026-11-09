import express from 'express';
import { createHealth, createLogger, correlationIdMiddleware } from '@shipstream/common';
import { createRedis, pingRedis } from '@shipstream/cache';
import { createMessagingRuntime } from '@shipstream/messaging';
import { metricsHandler } from '@shipstream/metrics';
import { createSimulator, httpWebhookTransport } from './simulator.js';

export { loadSimulatorConfig } from './config.js';

/**
 * @param {ReturnType<typeof import('./config.js').loadSimulatorConfig>} config
 * @param {{ redis?: import('ioredis').Redis, webhookUrl?: string | (() => Promise<string>), retryTiers?: object[] }} [shared]
 */
export function createSimulatorContainer(config, shared = {}) {
  const logger = createLogger({ service: config.service, level: config.logLevel });
  const redis = shared.redis ?? createRedis(config.redisUrl, { logger, name: config.service });
  const transport = httpWebhookTransport(shared.webhookUrl ?? config.webhookUrl, config.webhookSecret);
  const simulator = createSimulator({ redis, config, logger, transport });

  const messaging = createMessagingRuntime({
    service: config.service,
    config,
    logger,
    publishes: false,
    handlers: simulator.handlers,
    retryTiers: shared.retryTiers,
  });

  const health = createHealth();
  health.addCheck('redis', () => pingRedis(redis));
  health.addCheck('rabbitmq', messaging.healthCheck);

  const app = express();
  app.disable('x-powered-by');
  app.use(correlationIdMiddleware());
  app.use(health.router());
  app.get('/metrics', metricsHandler());
  app.get('/stats', async (_req, res) => res.json(await simulator.stats()));

  let timer = null;
  let ticking = Promise.resolve();
  const runTick = async () => {
    try {
      const r = await simulator.tick();
      if (r.advanced || r.final) logger.debug(r, 'Simulator tick');
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'Simulator tick failed');
    }
  };

  return {
    name: config.service,
    config,
    logger,
    app,
    health,
    redis,
    messaging,
    simulator,
    migrate: async () => {},
    async startBackground() {
      await messaging.start();
      if (!config.serverless) {
        timer = setInterval(() => {
          ticking = runTick();
        }, config.tickMs);
        timer.unref();
      }
    },
    async stopBackground() {
      if (timer) clearInterval(timer);
      await ticking;
      await messaging.stop();
    },
    pump: { ...messaging.pump, maintenance: () => simulator.tick() },
    async close() {
      if (!shared.redis) await redis.quit().catch(() => {});
    },
  };
}
