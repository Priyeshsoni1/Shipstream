import { RabbitConnection } from './connection.js';
import { createEventConsumer } from './consumer.js';
import { createOutboxRelay } from './outbox.js';
import { createAdminRouter } from './admin.js';

/**
 * Wires connection + outbox relay + consumer for one service, with a uniform lifecycle:
 *   start()  long-running mode: relay loop + push consumer
 *   stop()   stop consuming, wait for in-flight handlers, stop relay, close connection
 *   pump     serverless mode: { relayBatch(), pullBatch() } called on demand
 * @param {{
 *   service: string,
 *   config: { rabbitmqUrl: string, prefetch: number, outboxIntervalMs: number, serverless: boolean },
 *   logger: import('pino').Logger,
 *   knex?: import('knex').Knex,
 *   handlers?: Record<string, Function>,
 *   publishes?: boolean,
 *   retryTiers?: { name: string, ttlMs: number }[],
 * }} options
 */
export function createMessagingRuntime({
  service,
  config,
  logger,
  knex,
  handlers,
  publishes = true,
  retryTiers,
}) {
  const connection = new RabbitConnection({
    url: config.rabbitmqUrl,
    name: service,
    logger,
    autoReconnect: !config.serverless,
  });
  const relay =
    publishes && knex
      ? createOutboxRelay({ knex, connection, service, logger, intervalMs: config.outboxIntervalMs })
      : null;
  const consumer =
    handlers && Object.keys(handlers).length
      ? createEventConsumer({ service, connection, handlers, logger, prefetch: config.prefetch, retryTiers })
      : null;

  return {
    connection,
    relay,
    consumer,
    adminRouter: (guard) =>
      createAdminRouter({ service, connection, relay, guard, consumes: Boolean(consumer) }),
    healthCheck: async () => {
      if (config.serverless) {
        await connection.getChannel();
        return;
      }
      if (!connection.isConnected()) throw new Error('not connected');
    },
    async start() {
      if (config.serverless) return;
      // Connect in background so the HTTP server can start (readiness reports "down" until connected).
      const boot = async () => {
        await connection.getChannel();
        if (consumer) await consumer.start();
        relay?.start();
      };
      boot().catch((err) => {
        logger.warn({ err: { message: err.message } }, 'Messaging boot failed, retrying in 3s');
        const retry = setTimeout(() => this.start(), 3000);
        retry.unref();
      });
    },
    async stop() {
      if (consumer) await consumer.stop();
      if (relay) await relay.stop();
      await connection.close();
    },
    pump: {
      relayBatch: relay ? () => relay.relayBatch() : null,
      pullBatch: consumer ? (max) => consumer.pullBatch(max) : null,
    },
  };
}
