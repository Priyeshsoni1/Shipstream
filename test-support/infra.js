// Shared integration-test infrastructure.
// - In CI (and locally with Docker) real Postgres / Redis / RabbitMQ are started with Testcontainers.
// - If TEST_PG_URL, TEST_REDIS_URL and TEST_AMQP_URL are set, those servers are used instead.
// Every test file gets its own Postgres schema and unique queue names, so files never interfere.
import { randomUUID } from 'node:crypto';

let shared = null;

async function startContainers() {
  const { GenericContainer, Wait } = await import('testcontainers');
  const [pg, redis, rabbit] = await Promise.all([
    new GenericContainer('postgres:16-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start(),
    new GenericContainer('redis:7-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start(),
    new GenericContainer('rabbitmq:3.13-alpine')
      .withExposedPorts(5672)
      .withWaitStrategy(Wait.forLogMessage(/Server startup complete/))
      .withStartupTimeout(120000)
      .start(),
  ]);
  return {
    pgUrl: `postgres://test:test@${pg.getHost()}:${pg.getMappedPort(5432)}/test`,
    redisUrl: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    amqpUrl: `amqp://guest:guest@${rabbit.getHost()}:${rabbit.getMappedPort(5672)}`,
    stop: async () => Promise.all([pg.stop(), redis.stop(), rabbit.stop()]),
  };
}

/** @returns {Promise<{ pgUrl: string, redisUrl: string, amqpUrl: string, stop: () => Promise<unknown> }>} */
export async function startInfra() {
  if (process.env.TEST_PG_URL && process.env.TEST_REDIS_URL && process.env.TEST_AMQP_URL) {
    return {
      pgUrl: process.env.TEST_PG_URL,
      redisUrl: process.env.TEST_REDIS_URL,
      amqpUrl: process.env.TEST_AMQP_URL,
      stop: async () => {},
    };
  }
  shared ??= startContainers();
  const infra = await shared;
  return { ...infra, stop: async () => {} }; // containers are reaped by Testcontainers' Ryuk at process exit
}

export const uniqueName = (prefix) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

/** Base env for building service configs inside tests. */
export function testEnv(infra, schema, extra = {}) {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PORT: '0',
    DATABASE_URL: infra.pgUrl,
    DB_SCHEMA: schema,
    DB_POOL_MAX: '20',
    REDIS_URL: infra.redisUrl,
    RABBITMQ_URL: infra.amqpUrl,
    JWT_ACCESS_SECRET: 'test-secret-that-is-definitely-long-enough',
    CARRIER_WEBHOOK_SECRET: 'test-webhook-secret',
    SERVERLESS: 'true',
    MAIL_TRANSPORT: 'json',
    ...extra,
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function eventually(fn, { timeoutMs = 15000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      await sleep(intervalMs);
    }
  }
  throw lastErr;
}
