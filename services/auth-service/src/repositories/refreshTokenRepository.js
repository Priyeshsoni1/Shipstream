/** @param {import('knex').Knex} knex */
export function createRefreshTokenRepository(knex) {
  return {
    insert: (row, trx = knex) => trx('refresh_tokens').insert(row),
    /** Row-locks the token so two concurrent refreshes can't both rotate it. */
    findByHashForUpdate: (tokenHash, trx) =>
      trx('refresh_tokens').where({ token_hash: tokenHash }).forUpdate().first(),
    findByHash: (tokenHash) => knex('refresh_tokens').where({ token_hash: tokenHash }).first(),
    markRotated: (id, replacedBy, trx) =>
      trx('refresh_tokens').where({ id }).update({ revoked_at: trx.fn.now(), replaced_by: replacedBy }),
    revoke: (id, trx = knex) =>
      trx('refresh_tokens').where({ id }).whereNull('revoked_at').update({ revoked_at: trx.fn.now() }),
    revokeAllForUser: (userId, trx = knex) =>
      trx('refresh_tokens')
        .where({ user_id: userId })
        .whereNull('revoked_at')
        .update({ revoked_at: trx.fn.now() }),
  };
}
