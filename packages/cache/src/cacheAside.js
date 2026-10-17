import { cacheRequests } from '@shipstream/metrics';

/**
 * Cache-aside read: try Redis, fall back to the loader, populate on miss.
 * Redis failures degrade to a direct load instead of failing the request.
 * `null`/`undefined` results (e.g. not found) are not cached.
 * @template T
 * @param {{
 *   redis: import('ioredis').Redis,
 *   key: string,
 *   ttlSeconds: number,
 *   loader: () => Promise<T>,
 *   enabled?: boolean,
 *   service: string,
 *   cache: string,
 * }} options
 * @returns {Promise<{ value: T, cache: 'hit'|'miss'|'bypass'|'error' }>}
 */
export async function cacheAside({ redis, key, ttlSeconds, loader, enabled = true, service, cache }) {
  if (!enabled) {
    cacheRequests.inc({ service, cache, result: 'bypass' });
    return { value: await loader(), cache: 'bypass' };
  }
  let cached = null;
  try {
    cached = await redis.get(key);
  } catch {
    cacheRequests.inc({ service, cache, result: 'error' });
    return { value: await loader(), cache: 'error' };
  }
  if (cached !== null) {
    cacheRequests.inc({ service, cache, result: 'hit' });
    return { value: JSON.parse(cached), cache: 'hit' };
  }
  cacheRequests.inc({ service, cache, result: 'miss' });
  const value = await loader();
  if (value !== null && value !== undefined) {
    redis.set(key, JSON.stringify(value), 'EX', ttlSeconds).catch(() => {});
  }
  return { value, cache: 'miss' };
}

/** Deletes keys, swallowing Redis errors (TTL is the safety net). */
export async function invalidate(redis, ...keys) {
  try {
    if (keys.length) await redis.del(...keys);
  } catch {
    /* TTL will expire it */
  }
}

/**
 * Versioned namespaces: bump the version to invalidate every key in the namespace at once
 * (old keys simply age out by TTL). Used for the product catalog.
 */
export async function getNamespaceVersion(redis, namespace) {
  try {
    return (await redis.get(`ver:${namespace}`)) ?? '0';
  } catch {
    return 'unavailable';
  }
}

export async function bumpNamespaceVersion(redis, namespace) {
  try {
    return await redis.incr(`ver:${namespace}`);
  } catch {
    return null;
  }
}
