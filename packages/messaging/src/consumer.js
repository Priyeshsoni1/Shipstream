import { runWithContext } from '@shipstream/common';
import { parseEvent } from '@shipstream/contracts';
import { eventsConsumed, queueDepth } from '@shipstream/metrics';
import { assertServiceTopology, DEFAULT_RETRY_TIERS, queueNames } from './topology.js';
import { sendToQueueConfirmed } from './publisher.js';

/** Throw from a handler to skip retries and park the message in the DLQ immediately. */
export class NonRetryableError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'NonRetryableError';
    this.nonRetryable = true;
  }
}

function forwardProps(msg, headers) {
  const p = msg.properties;
  return {
    contentType: p.contentType ?? 'application/json',
    messageId: p.messageId,
    type: p.type,
    timestamp: p.timestamp,
    headers,
  };
}

/**
 * Event consumer with manual ack, retry ladder and DLQ.
 *
 *  - success          → ack
 *  - handler throws   → copy to next retry tier with x-retry-count+1, then ack original
 *  - retries exhausted / invalid payload / NonRetryableError → copy to DLQ, ack original
 *
 * Copies are published with confirms *before* the original is acked, so a crash in between
 * produces a duplicate (handled by idempotent handlers) and never a loss.
 *
 * @param {{
 *   service: string,
 *   connection: import('./connection.js').RabbitConnection,
 *   handlers: Record<string, (event: any, meta: { retryCount: number }) => Promise<unknown>>,
 *   logger: import('pino').Logger,
 *   prefetch?: number,
 *   maxRetries?: number,
 *   retryTiers?: { name: string, ttlMs: number }[],
 * }} options
 */
export function createEventConsumer({
  service,
  connection,
  handlers,
  logger,
  prefetch = 10,
  maxRetries = 3,
  retryTiers = DEFAULT_RETRY_TIERS,
}) {
  const q = queueNames(service, retryTiers);
  const bindings = Object.keys(handlers);
  const inFlight = new Set();
  let consumerTag = null;
  let consumeChannel = null;
  let running = false;
  let topologyReadyFor = null;
  let depthTimer = null;

  async function ensureTopology(channel) {
    if (topologyReadyFor === channel) return;
    await assertServiceTopology(channel, { service, bindings, retryTiers });
    topologyReadyFor = channel;
  }

  async function park(channel, msg, reason, retryCount, eventType) {
    const headers = {
      ...(msg.properties.headers ?? {}),
      'x-retry-count': retryCount,
      'x-dlq-reason': String(reason).slice(0, 1000),
      'x-failed-at': new Date().toISOString(),
      'x-original-routing-key': msg.fields.routingKey,
    };
    await sendToQueueConfirmed(channel, q.dlq, msg.content, forwardProps(msg, headers));
    channel.ack(msg);
    eventsConsumed.inc({ service, event_type: eventType ?? 'unknown', result: 'dlq' });
    logger.error({ reason, retryCount, eventType }, 'Message moved to DLQ');
    return 'dlq';
  }

  /**
   * Processes a single delivery. Shared by the long-running consumer and serverless pullBatch().
   * @param {import('amqplib').ConfirmChannel} channel
   * @param {import('amqplib').Message} msg
   * @returns {Promise<'success'|'retry'|'dlq'>}
   */
  async function processMessage(channel, msg) {
    const retryCount = Number(msg.properties.headers?.['x-retry-count'] ?? 0);
    let event;
    try {
      event = parseEvent(JSON.parse(msg.content.toString('utf8')));
    } catch (err) {
      return park(channel, msg, `invalid message: ${err.message}`, retryCount, msg.properties.type);
    }

    const handler = handlers[event.eventType];
    if (!handler) return park(channel, msg, `no handler for ${event.eventType}`, retryCount, event.eventType);

    return runWithContext({ correlationId: event.correlationId, eventId: event.eventId }, async () => {
      try {
        await handler(event, { retryCount });
        channel.ack(msg);
        eventsConsumed.inc({ service, event_type: event.eventType, result: 'success' });
        logger.debug({ eventType: event.eventType }, 'Event handled');
        return 'success';
      } catch (err) {
        if (err?.nonRetryable) return park(channel, msg, err.message, retryCount, event.eventType);
        if (retryCount >= maxRetries) {
          return park(channel, msg, `retries exhausted: ${err.message}`, retryCount, event.eventType);
        }
        const tierQueue = q.retry[Math.min(retryCount, q.retry.length - 1)];
        const headers = {
          ...(msg.properties.headers ?? {}),
          'x-retry-count': retryCount + 1,
          'x-last-error': String(err.message).slice(0, 500),
        };
        await sendToQueueConfirmed(channel, tierQueue, msg.content, forwardProps(msg, headers));
        channel.ack(msg);
        eventsConsumed.inc({ service, event_type: event.eventType, result: 'retry' });
        logger.warn(
          { err: { message: err.message }, retryCount: retryCount + 1, tierQueue },
          'Handler failed, scheduled retry',
        );
        return 'retry';
      }
    });
  }

  function track(promise) {
    inFlight.add(promise);
    promise.finally(() => inFlight.delete(promise));
    return promise;
  }

  async function subscribe(channel) {
    await ensureTopology(channel);
    await channel.prefetch(prefetch);
    const res = await channel.consume(
      q.main,
      (msg) => {
        if (!msg) return;
        track(
          processMessage(channel, msg).catch((err) => {
            // Publishing the retry/DLQ copy failed (broker down). Leave unacked; broker will redeliver.
            logger.error({ err: { message: err.message } }, 'Failed to settle message');
          }),
        );
      },
      { noAck: false },
    );
    consumerTag = res.consumerTag;
    consumeChannel = channel;
    logger.info({ queue: q.main, bindings, prefetch }, 'Consumer started');
  }

  const onConnected = (channel) => {
    if (running) subscribe(channel).catch((err) => logger.error({ err }, 'Re-subscribe failed'));
  };

  async function refreshDepth() {
    try {
      const channel = await connection.getChannel();
      const [main, dlq] = await Promise.all([channel.checkQueue(q.main), channel.checkQueue(q.dlq)]);
      queueDepth.set({ service, queue: 'main' }, main.messageCount);
      queueDepth.set({ service, queue: 'dlq' }, dlq.messageCount);
    } catch {
      /* broker unavailable; next tick */
    }
  }

  return {
    queues: q,
    processMessage,

    async start() {
      running = true;
      connection.off('connected', onConnected);
      connection.on('connected', onConnected);
      const channel = await connection.getChannel();
      await subscribe(channel);
      depthTimer = setInterval(refreshDepth, 15000);
      depthTimer.unref();
    },

    /** Stop receiving new deliveries and wait for in-flight handlers to settle. */
    async stop() {
      running = false;
      connection.off('connected', onConnected);
      if (depthTimer) clearInterval(depthTimer);
      if (consumerTag && consumeChannel) {
        try {
          await consumeChannel.cancel(consumerTag);
        } catch {
          /* channel already gone */
        }
      }
      consumerTag = null;
      await Promise.allSettled([...inFlight]);
    },

    /**
     * Serverless mode: pull up to `max` messages with basic.get and process them one by one.
     * @param {number} [max]
     */
    async pullBatch(max = 20) {
      const channel = await connection.getChannel();
      await ensureTopology(channel);
      const counts = { success: 0, retry: 0, dlq: 0 };
      for (let i = 0; i < max; i += 1) {
        const msg = await channel.get(q.main, { noAck: false });
        if (!msg) break;
        const result = await processMessage(channel, msg);
        counts[result] += 1;
      }
      return counts;
    },

    async ensureTopology() {
      await ensureTopology(await connection.getChannel());
    },

    inFlightCount: () => inFlight.size,
  };
}
