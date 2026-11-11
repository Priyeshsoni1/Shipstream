import { applyKeyset } from '@shipstream/common';

/** @param {import('knex').Knex} knex */
export function createNotificationRepository(knex) {
  return {
    insert: (trx, row) => trx('notifications').insert(row).onConflict('source_event_id').ignore(),
    findById: (id) => knex('notifications').where({ id }).first(),
    list({ userId, cursor, limit }) {
      const q = knex('notifications').select('*');
      if (userId) q.where({ user_id: userId });
      return applyKeyset(q, { cursor, limit });
    },
    /** Claims due notifications; SKIP LOCKED lets several senders run side by side. */
    claimDue: (trx, limit) =>
      trx('notifications')
        .where({ status: 'PENDING' })
        .andWhere('next_attempt_at', '<=', trx.fn.now())
        .orderBy('next_attempt_at', 'asc')
        .limit(limit)
        .forUpdate()
        .skipLocked(),
    markSent: (trx, id, { previewUrl }) =>
      trx('notifications')
        .where({ id })
        .update({
          status: 'SENT',
          sent_at: trx.fn.now(),
          preview_url: previewUrl,
          attempts: trx.raw('attempts + 1'),
          last_error: null,
        }),
    markFailedAttempt: (trx, id, { attempts, error, final, retryInSeconds }) =>
      trx('notifications')
        .where({ id })
        .update({
          attempts,
          last_error: String(error).slice(0, 1000),
          status: final ? 'FAILED' : 'PENDING',
          next_attempt_at: trx.raw(`now() + (? || ' seconds')::interval`, [String(retryInSeconds)]),
        }),
  };
}
