/** @param {import('knex').Knex} knex */
export function createIdempotencyRepository(knex) {
  return {
    /** @returns {Promise<boolean>} true if this call created the key (i.e. owns the request) */
    async tryInsert({ userId, key, requestHash }) {
      const rows = await knex('idempotency_keys')
        .insert({ user_id: userId, key, request_hash: requestHash, status: 'IN_PROGRESS' })
        .onConflict(['user_id', 'key'])
        .ignore()
        .returning('key');
      return rows.length === 1;
    },
    find: ({ userId, key }) => knex('idempotency_keys').where({ user_id: userId, key }).first(),
    deleteExact: ({ userId, key, createdAt }) =>
      knex('idempotency_keys').where({ user_id: userId, key, created_at: createdAt }).del(),
    complete: (trx, { userId, key, code, body }) =>
      trx('idempotency_keys')
        .where({ user_id: userId, key })
        .update({
          status: 'COMPLETED',
          response_code: code,
          response_body: JSON.stringify(body),
          completed_at: trx.fn.now(),
        }),
    abandon: ({ userId, key }) =>
      knex('idempotency_keys').where({ user_id: userId, key, status: 'IN_PROGRESS' }).del(),
    deleteOlderThan: (hours) =>
      knex('idempotency_keys')
        .where('created_at', '<', knex.raw(`now() - (? || ' hours')::interval`, [String(hours)]))
        .del(),
  };
}
