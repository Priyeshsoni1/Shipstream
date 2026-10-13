import { errors } from './errors.js';

/** Opaque keyset cursor: base64url(JSON). */
export function encodeCursor(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!value || typeof value !== 'object') throw new Error('bad cursor');
    return value;
  } catch {
    throw errors.badRequest('INVALID_CURSOR', 'Pagination cursor is malformed');
  }
}

/**
 * Applies (created_at DESC, id DESC) keyset pagination to a Knex query.
 * Fetches limit+1 rows to know whether another page exists.
 * @param {import('knex').Knex.QueryBuilder} query
 * @param {{ cursor?: string, limit: number, table?: string }} options
 */
export function applyKeyset(query, { cursor, limit, table }) {
  const col = (c) => (table ? `${table}.${c}` : c);
  const decoded = decodeCursor(cursor);
  if (decoded) {
    query.where((qb) =>
      qb
        .where(col('created_at'), '<', decoded.createdAt)
        .orWhere((q2) =>
          q2.where(col('created_at'), '=', decoded.createdAt).andWhere(col('id'), '<', decoded.id),
        ),
    );
  }
  return query
    .orderBy([
      { column: col('created_at'), order: 'desc' },
      { column: col('id'), order: 'desc' },
    ])
    .limit(limit + 1);
}

/** Turns limit+1 rows into `{ data, nextCursor }`. */
export function toPage(rows, limit) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data[data.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ createdAt: new Date(last.created_at ?? last.createdAt).toISOString(), id: last.id })
      : null;
  return { data, nextCursor };
}
