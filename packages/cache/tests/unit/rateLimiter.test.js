import express from 'express';
import request from 'supertest';
import { createLogger, finalizeApp } from '@shipstream/common';
import { rateLimit } from '../../src/index.js';

/** In-memory stand-in implementing the same sliding-window contract as the Lua script. */
function fakeRedis() {
  const sets = new Map();
  return {
    async slidingWindow(key, now, windowMs, limit) {
      const hits = (sets.get(key) ?? []).filter((t) => t > now - windowMs);
      if (hits.length < limit) {
        hits.push(now);
        sets.set(key, hits);
        return [1, limit - hits.length, 0];
      }
      sets.set(key, hits);
      return [0, 0, windowMs - (now - hits[0])];
    },
  };
}

const logger = createLogger({ service: 'test', level: 'silent' });

function appWith(redis, opts = {}) {
  const app = express();
  app.set('trust proxy', true);
  app.get(
    '/',
    rateLimit({
      redis,
      name: 'test',
      service: 'svc',
      windowMs: 60_000,
      max: 3,
      keyGenerator: (req) => req.ip,
      ...opts,
    }),
    (_req, res) => res.json({ ok: true }),
  );
  return finalizeApp(app, logger);
}

describe('rate limiter middleware', () => {
  test('allows up to the limit, then 429 with Retry-After and X-RateLimit headers', async () => {
    const app = appWith(fakeRedis());
    for (let i = 0; i < 3; i += 1) {
      const ok = await request(app).get('/');
      expect(ok.status).toBe(200);
      expect(ok.headers['x-ratelimit-remaining']).toBe(String(2 - i));
    }
    const blocked = await request(app).get('/');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['x-ratelimit-limit']).toBe('3');
  });

  test('keys are independent', async () => {
    const app = appWith(fakeRedis());
    for (let i = 0; i < 3; i += 1) await request(app).get('/').set('X-Forwarded-For', '1.1.1.1');
    expect((await request(app).get('/').set('X-Forwarded-For', '1.1.1.1')).status).toBe(429);
    expect((await request(app).get('/').set('X-Forwarded-For', '2.2.2.2')).status).toBe(200);
  });

  test('fails open when Redis errors, and can be disabled', async () => {
    const broken = { slidingWindow: async () => Promise.reject(new Error('down')) };
    expect((await request(appWith(broken)).get('/')).status).toBe(200);
    const app = appWith(fakeRedis(), { enabled: false, max: 0 });
    expect((await request(app).get('/')).status).toBe(200);
  });
});
