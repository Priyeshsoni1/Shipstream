import { Router } from 'express';
import { errors } from '@shipstream/common';
import { DEFAULT_RETRY_TIERS, queueNames } from './topology.js';
import { sendToQueueConfirmed } from './publisher.js';

function describe(msg) {
  let body;
  try {
    body = JSON.parse(msg.content.toString('utf8'));
  } catch {
    body = msg.content.toString('utf8').slice(0, 2000);
  }
  const h = msg.properties.headers ?? {};
  return {
    eventId: body?.eventId ?? msg.properties.messageId ?? null,
    eventType: body?.eventType ?? msg.properties.type ?? null,
    reason: h['x-dlq-reason'] ?? null,
    retryCount: h['x-retry-count'] ?? 0,
    failedAt: h['x-failed-at'] ?? null,
    originalRoutingKey: h['x-original-routing-key'] ?? null,
    body,
  };
}

/**
 * Peek at up to `limit` DLQ messages without removing them.
 * Messages are fetched first and only then nacked back, so we don't re-read the same one.
 */
export async function peekDlq(connection, service, limit = 10) {
  const channel = await connection.getChannel();
  const q = queueNames(service);
  const { messageCount } = await channel.checkQueue(q.dlq);
  const held = [];
  for (let i = 0; i < limit; i += 1) {
    const msg = await channel.get(q.dlq, { noAck: false });
    if (!msg) break;
    held.push(msg);
  }
  const messages = held.map(describe);
  for (const msg of held) channel.nack(msg, false, true);
  return { queue: q.dlq, count: messageCount, messages };
}

/**
 * Moves DLQ messages back to the main queue with a fresh retry budget.
 * @param {{ limit?: number, eventId?: string }} [options]
 */
export async function replayDlq(connection, service, { limit = 100, eventId } = {}) {
  const channel = await connection.getChannel();
  const q = queueNames(service);
  const skipped = [];
  let replayed = 0;
  for (let i = 0; i < limit; i += 1) {
    const msg = await channel.get(q.dlq, { noAck: false });
    if (!msg) break;
    const info = describe(msg);
    if (eventId && info.eventId !== eventId) {
      skipped.push(msg);
      continue;
    }
    const headers = {
      ...(msg.properties.headers ?? {}),
      'x-retry-count': 0,
      'x-replayed-at': new Date().toISOString(),
    };
    await sendToQueueConfirmed(channel, q.main, msg.content, {
      contentType: msg.properties.contentType,
      messageId: msg.properties.messageId,
      type: msg.properties.type,
      headers,
    });
    channel.ack(msg);
    replayed += 1;
    if (eventId) break;
  }
  for (const msg of skipped) channel.nack(msg, false, true);
  return { replayed };
}

/**
 * Admin routes: GET /admin/dlq, POST /admin/dlq/replay, GET /admin/outbox/stats.
 * @param {{
 *   service: string,
 *   connection?: import('./connection.js').RabbitConnection,
 *   relay?: { stats(): Promise<object> },
 *   guard: import('express').RequestHandler[],
 *   consumes?: boolean,
 * }} options
 */
export function createAdminRouter({ service, connection, relay, guard, consumes = true }) {
  const router = Router();
  router.use('/admin', ...guard);

  if (consumes && connection) {
    router.get('/admin/dlq', async (req, res) => {
      const limit = Math.min(Number(req.query.limit ?? 10) || 10, 50);
      res.json(await peekDlq(connection, service, limit));
    });
    router.post('/admin/dlq/replay', async (req, res) => {
      const limit = Math.min(Number(req.body?.limit ?? 100) || 100, 1000);
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId : undefined;
      res.json(await replayDlq(connection, service, { limit, eventId }));
    });
  }

  router.get('/admin/outbox/stats', async (_req, res) => {
    if (!relay) throw errors.notFound('OUTBOX_NOT_AVAILABLE', `${service} does not publish events`);
    res.json({ service, ...(await relay.stats()) });
  });

  return router;
}

export { DEFAULT_RETRY_TIERS };
