import {
  createRedis,
  cacheAside,
  hit,
  invalidate,
  bumpNamespaceVersion,
  getNamespaceVersion,
} from '../../src/index.js';
import { startInfra, uniqueName } from '../../../../test-support/infra.js';

let redis;
beforeAll(async () => {
  const infra = await startInfra();
  redis = createRedis(infra.redisUrl);
});
afterAll(() => redis.quit());

describe('sliding window limiter (Lua, real Redis)', () => {
  test('exactly `max` hits allowed inside the window, even when fired concurrently', async () => {
    const key = uniqueName('rl');
    const results = await Promise.all(
      Array.from({ length: 40 }, () => hit(redis, { key, windowMs: 2000, max: 15 })),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(15);
    const denied = results.find((r) => !r.allowed);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    expect(denied.retryAfterMs).toBeLessThanOrEqual(2000);
  });

  test('window slides: old hits expire', async () => {
    const key = uniqueName('rl');
    const t0 = Date.now();
    for (let i = 0; i < 3; i += 1) await hit(redis, { key, windowMs: 1000, max: 3, now: t0 });
    expect((await hit(redis, { key, windowMs: 1000, max: 3, now: t0 + 500 })).allowed).toBe(false);
    expect((await hit(redis, { key, windowMs: 1000, max: 3, now: t0 + 1001 })).allowed).toBe(true);
  });
});

describe('cache-aside', () => {
  test('miss → hit → invalidate → miss; null results are not cached', async () => {
    const key = uniqueName('ca');
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return { n: loads };
    };
    const opts = { redis, key, ttlSeconds: 30, loader, service: 'test', cache: 'test' };
    expect(await cacheAside(opts)).toEqual({ value: { n: 1 }, cache: 'miss' });
    await new Promise((r) => setTimeout(r, 20));
    expect(await cacheAside(opts)).toEqual({ value: { n: 1 }, cache: 'hit' });
    await invalidate(redis, key);
    expect((await cacheAside(opts)).cache).toBe('miss');

    const nullKey = uniqueName('ca');
    await cacheAside({ ...opts, key: nullKey, loader: async () => null });
    expect(await redis.exists(nullKey)).toBe(0);
    expect((await cacheAside({ ...opts, enabled: false })).cache).toBe('bypass');
  });

  test('namespace versions', async () => {
    const ns = uniqueName('ns');
    expect(await getNamespaceVersion(redis, ns)).toBe('0');
    await bumpNamespaceVersion(redis, ns);
    expect(await getNamespaceVersion(redis, ns)).toBe('1');
  });
});
