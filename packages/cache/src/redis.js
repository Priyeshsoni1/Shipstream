import Redis from 'ioredis';

/**
 * Creates an ioredis client. Works with local Redis (`redis://`) and TLS providers such as
 * Upstash (`rediss://`).
 * @param {string} url
 * @param {{ logger?: import('pino').Logger, name?: string }} [options]
 */
export function createRedis(url, { logger, name = 'shipstream' } = {}) {
  const client = new Redis(url, {
    connectionName: name,
    maxRetriesPerRequest: 2,
    enableAutoPipelining: true,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  let lastLog = 0;
  client.on('error', (err) => {
    // Avoid flooding logs while Redis is down.
    if (Date.now() - lastLog > 10000) {
      lastLog = Date.now();
      logger?.warn({ err: { message: err.message } }, 'Redis error');
    }
  });
  return client;
}

/** @param {import('ioredis').Redis} redis */
export const pingRedis = async (redis) => {
  const pong = await redis.ping();
  if (pong !== 'PONG') throw new Error(`unexpected ping reply ${pong}`);
};
