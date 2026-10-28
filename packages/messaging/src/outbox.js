import { eventsPublished, outboxPending, outboxPublishLag } from '@shipstream/metrics';
import { assertSubscriberQueues } from './topology.js';
import { publishEvent } from './publisher.js';

/**
 * Writes an event to the outbox inside the caller's transaction.
 * The business change and the event commit (or roll back) together — no dual write.
 * @param {import('knex').Knex.Transaction} trx
 * @param {{ eventId: string, eventType: string, eventVersion: number, occurredAt: string, correlationId: string, producer: string, payload: object }} event
 * @param {{ aggregateType: string, aggregateId: string }} aggregate
 */
export async function addToOutbox(trx, event, { aggregateType, aggregateId }) {
  await trx('outbox').insert({
    id: event.eventId,
    aggregate_type: aggregateType,
    aggregate_id: aggregateId,
    event_type: event.eventType,
    payload: event.payload,
    headers: {
      correlationId: event.correlationId,
      producer: event.producer,
      eventVersion: event.eventVersion,
      occurredAt: event.occurredAt,
    },
    attempts: 0,
  });
}

/** Rebuilds the wire envelope from an outbox row. */
export function rowToEnvelope(row) {
  const headers = row.headers ?? {};
  return {
    eventId: row.id,
    eventType: row.event_type,
    eventVersion: headers.eventVersion ?? 1,
    occurredAt: headers.occurredAt ?? new Date(row.created_at).toISOString(),
    correlationId: headers.correlationId ?? row.id,
    producer: headers.producer ?? 'unknown',
    payload: row.payload,
  };
}

/**
 * Outbox relay. Each batch runs in its own transaction and claims rows with
 * `FOR UPDATE SKIP LOCKED`, so any number of relay instances can run concurrently without
 * double-publishing in normal operation. Rows are marked published only after broker confirm.
 *
 * Delivery guarantee: at-least-once (a crash between confirm and commit republishes the batch,
 * which idempotent consumers absorb).
 *
 * @param {{
 *   knex: import('knex').Knex,
 *   connection: import('./connection.js').RabbitConnection,
 *   service: string,
 *   logger: import('pino').Logger,
 *   batchSize?: number,
 *   intervalMs?: number,
 *   retentionDays?: number,
 * }} options
 */
export function createOutboxRelay({
  knex,
  connection,
  service,
  logger,
  batchSize = 100,
  intervalMs = 500,
  retentionDays = 7,
}) {
  let timer = null;
  let running = false;
  let current = Promise.resolve();
  let lastGaugeAt = 0;
  let lastCleanupAt = 0;
  let exchangeReadyFor = null;

  async function relayBatch() {
    const published = await knex.transaction(async (trx) => {
      const rows = await trx('outbox')
        .whereNull('published_at')
        .orderBy('created_at', 'asc')
        .limit(batchSize)
        .forUpdate()
        .skipLocked();
      if (rows.length === 0) return 0;

      const channel = await connection.getChannel();
      if (exchangeReadyFor !== channel) {
        await assertSubscriberQueues(channel);
        exchangeReadyFor = channel;
      }

      // Publish the whole batch on one channel (ordering preserved), then await all confirms.
      const results = await Promise.allSettled(rows.map((row) => publishEvent(channel, rowToEnvelope(row))));
      const ok = [];
      for (const [i, result] of results.entries()) {
        const row = rows[i];
        if (result.status === 'fulfilled') {
          ok.push(row.id);
          eventsPublished.inc({ service, event_type: row.event_type });
          outboxPublishLag.observe({ service }, (Date.now() - new Date(row.created_at).getTime()) / 1000);
        } else {
          await trx('outbox')
            .where({ id: row.id })
            .update({
              attempts: trx.raw('attempts + 1'),
              last_error: String(result.reason?.message).slice(0, 1000),
            });
        }
      }
      if (ok.length) {
        await trx('outbox')
          .whereIn('id', ok)
          .update({ published_at: trx.fn.now(), attempts: trx.raw('attempts + 1'), last_error: null });
      }
      return ok.length;
    });
    if (published) logger.debug({ published }, 'Outbox batch published');
    return published;
  }

  async function updatePendingGauge() {
    const [{ count }] = await knex('outbox').whereNull('published_at').count({ count: '*' });
    outboxPending.set({ service }, Number(count));
  }

  /** Deletes published rows older than the retention window. */
  async function cleanup() {
    const deleted = await knex('outbox')
      .whereNotNull('published_at')
      .andWhere('published_at', '<', knex.raw(`now() - (? || ' days')::interval`, [String(retentionDays)]))
      .del();
    if (deleted) logger.info({ deleted }, 'Outbox cleanup');
    return deleted;
  }

  async function tick() {
    if (!running) return;
    let delay = intervalMs;
    try {
      const n = await relayBatch();
      if (n === batchSize) delay = 0; // backlog: keep draining
      const now = Date.now();
      if (now - lastGaugeAt > 5000) {
        lastGaugeAt = now;
        await updatePendingGauge();
      }
      if (now - lastCleanupAt > 3600_000) {
        lastCleanupAt = now;
        await cleanup();
      }
    } catch (err) {
      delay = Math.min(10000, intervalMs * 10);
      logger.warn({ err: { message: err.message } }, 'Outbox relay tick failed');
    }
    if (running) timer = setTimeout(() => (current = tick()), delay);
  }

  return {
    relayBatch,
    cleanup,
    start() {
      if (running) return;
      running = true;
      current = tick();
    },
    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      await current;
    },
    async stats() {
      const [row] = await knex('outbox').select(
        knex.raw('count(*) filter (where published_at is null)::int as pending'),
        knex.raw('count(*) filter (where published_at is not null)::int as published'),
        knex.raw('count(*) filter (where published_at is null and attempts > 0)::int as failing'),
        knex.raw(
          'coalesce(extract(epoch from (now() - min(created_at) filter (where published_at is null))), 0)::float as oldest_pending_age_seconds',
        ),
      );
      return {
        pending: row.pending,
        published: row.published,
        failing: row.failing,
        oldestPendingAgeSeconds: Number(
          row.oldest_pending_age_seconds.toFixed?.(3) ?? row.oldest_pending_age_seconds,
        ),
      };
    },
  };
}
