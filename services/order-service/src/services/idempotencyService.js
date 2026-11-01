import { errors, hashRequestBody } from '@shipstream/common';

const STALE_IN_PROGRESS_MS = 60_000;

/**
 * Idempotency-Key handling for POST /orders.
 *  - first request with a key          → { state: 'new' }   (caller does the work)
 *  - same key + same body, completed   → { state: 'replay', code, body }
 *  - same key + different body         → 422 IDEMPOTENCY_KEY_REUSED
 *  - same key while first is running   → 409 IDEMPOTENCY_REQUEST_IN_PROGRESS
 *  - key older than the TTL            → treated as new
 * An IN_PROGRESS row older than 60s is assumed to belong to a crashed request and is reclaimed.
 */
export function createIdempotencyService({ repo, ttlHours }) {
  return {
    async begin({ userId, key, body }) {
      const requestHash = hashRequestBody(body);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await repo.tryInsert({ userId, key, requestHash })) return { state: 'new' };

        const row = await repo.find({ userId, key });
        if (!row) continue; // deleted between insert and read; try again
        const ageMs = Date.now() - new Date(row.created_at).getTime();
        const expired = ageMs > ttlHours * 3600_000;
        const stale = row.status === 'IN_PROGRESS' && ageMs > STALE_IN_PROGRESS_MS;
        if (expired || stale) {
          await repo.deleteExact({ userId, key, createdAt: row.created_at });
          continue;
        }
        if (row.request_hash !== requestHash) {
          throw errors.unprocessable(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request body',
          );
        }
        if (row.status === 'IN_PROGRESS') {
          throw errors.conflict(
            'IDEMPOTENCY_REQUEST_IN_PROGRESS',
            'A request with this Idempotency-Key is still being processed',
          );
        }
        const storedBody =
          typeof row.response_body === 'string' ? JSON.parse(row.response_body) : row.response_body;
        return { state: 'replay', code: row.response_code, body: storedBody };
      }
      throw errors.conflict(
        'IDEMPOTENCY_REQUEST_IN_PROGRESS',
        'Could not acquire Idempotency-Key, retry shortly',
      );
    },
    complete: (trx, args) => repo.complete(trx, args),
    abandon: (args) => repo.abandon(args),
    purgeExpired: () => repo.deleteOlderThan(ttlHours),
  };
}
