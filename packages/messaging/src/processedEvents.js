/**
 * Runs `fn` exactly once per eventId. The processed_events insert, the business change and any
 * new outbox rows share one transaction: either all commit, or none do (and the message retries).
 * @template T
 * @param {import('knex').Knex} knex
 * @param {{ eventId: string, eventType: string }} event
 * @param {(trx: import('knex').Knex.Transaction) => Promise<T>} fn
 * @returns {Promise<{ duplicate: boolean, result?: T }>}
 */
export async function handleOnce(knex, event, fn) {
  return knex.transaction(async (trx) => {
    const inserted = await trx('processed_events')
      .insert({ event_id: event.eventId, event_type: event.eventType })
      .onConflict('event_id')
      .ignore()
      .returning('event_id');
    if (inserted.length === 0) return { duplicate: true };
    const result = await fn(trx);
    return { duplicate: false, result };
  });
}

/**
 * Wraps a handler map so every handler runs through handleOnce.
 * @param {import('knex').Knex} knex
 * @param {Record<string, (event: any, trx: import('knex').Knex.Transaction) => Promise<unknown>>} handlers
 * @param {import('pino').Logger} [logger]
 */
export function idempotentHandlers(knex, handlers, logger) {
  return Object.fromEntries(
    Object.entries(handlers).map(([type, fn]) => [
      type,
      async (event) => {
        const { duplicate } = await handleOnce(knex, event, (trx) => fn(event, trx));
        if (duplicate) logger?.info({ eventType: type }, 'Duplicate event skipped');
      },
    ]),
  );
}
