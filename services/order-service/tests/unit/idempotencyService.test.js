import { hashRequestBody } from '@shipstream/common';
import { createIdempotencyService } from '../../src/services/idempotencyService.js';

function fakeRepo() {
  const rows = new Map();
  const k = ({ userId, key }) => `${userId}:${key}`;
  return {
    rows,
    async tryInsert({ userId, key, requestHash }) {
      if (rows.has(k({ userId, key }))) return false;
      rows.set(k({ userId, key }), {
        user_id: userId,
        key,
        request_hash: requestHash,
        status: 'IN_PROGRESS',
        created_at: new Date(),
      });
      return true;
    },
    find: async (a) => rows.get(k(a)),
    deleteExact: async (a) => rows.delete(k(a)),
    async complete(_trx, { userId, key, code, body }) {
      Object.assign(rows.get(k({ userId, key })), {
        status: 'COMPLETED',
        response_code: code,
        response_body: JSON.stringify(body),
      });
    },
    abandon: async (a) => rows.delete(k(a)),
    deleteOlderThan: async () => 0,
  };
}

const userId = 'u1';
const key = 'k1';
const body = { items: [{ skuId: 's', quantity: 1 }] };

describe('idempotency service', () => {
  test('first call is new, repeat after completion replays the stored response', async () => {
    const repo = fakeRepo();
    const svc = createIdempotencyService({ repo, ttlHours: 24 });
    expect(await svc.begin({ userId, key, body })).toEqual({ state: 'new' });
    await svc.complete(null, { userId, key, code: 201, body: { id: 'order-1' } });
    expect(await svc.begin({ userId, key, body })).toEqual({
      state: 'replay',
      code: 201,
      body: { id: 'order-1' },
    });
  });

  test('same key with a different body → 422', async () => {
    const svc = createIdempotencyService({ repo: fakeRepo(), ttlHours: 24 });
    await svc.begin({ userId, key, body });
    await expect(svc.begin({ userId, key, body: { other: true } })).rejects.toMatchObject({
      status: 422,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  test('concurrent duplicate while in progress → 409', async () => {
    const svc = createIdempotencyService({ repo: fakeRepo(), ttlHours: 24 });
    await svc.begin({ userId, key, body });
    await expect(svc.begin({ userId, key, body })).rejects.toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
    });
  });

  test('expired keys and stale in-progress keys are reclaimed', async () => {
    const repo = fakeRepo();
    const svc = createIdempotencyService({ repo, ttlHours: 24 });
    repo.rows.set(`${userId}:${key}`, {
      request_hash: hashRequestBody({ old: true }),
      status: 'COMPLETED',
      created_at: new Date(Date.now() - 25 * 3600_000),
    });
    expect(await svc.begin({ userId, key, body })).toEqual({ state: 'new' });

    repo.rows.set(`${userId}:k2`, {
      request_hash: hashRequestBody(body),
      status: 'IN_PROGRESS',
      created_at: new Date(Date.now() - 120_000),
    });
    expect(await svc.begin({ userId, key: 'k2', body })).toEqual({ state: 'new' });
  });

  test('keys are scoped per user', async () => {
    const svc = createIdempotencyService({ repo: fakeRepo(), ttlHours: 24 });
    await svc.begin({ userId: 'a', key, body });
    expect(await svc.begin({ userId: 'b', key, body: { different: 1 } })).toEqual({ state: 'new' });
  });
});
