import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import {
  AppError,
  createBaseApp,
  createHealth,
  createLogger,
  decodeCursor,
  encodeCursor,
  errors,
  finalizeApp,
  hashRequestBody,
  loadConfig,
  stableStringify,
  toPage,
  validate,
} from '../../src/index.js';

const logger = createLogger({ service: 'test', level: 'silent' });

describe('stable hashing', () => {
  test('key order does not change the hash', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[3,{"e":2,"f":1}],"d":2},"b":1}',
    );
    expect(hashRequestBody({ x: 1, y: 2 })).toBe(hashRequestBody({ y: 2, x: 1 }));
    expect(hashRequestBody({ x: 1 })).not.toBe(hashRequestBody({ x: 2 }));
  });
});

describe('keyset pagination', () => {
  test('cursor round-trips and malformed cursors are rejected', () => {
    const c = encodeCursor({ createdAt: '2026-01-01T00:00:00.000Z', id: 'abc' });
    expect(decodeCursor(c)).toEqual({ createdAt: '2026-01-01T00:00:00.000Z', id: 'abc' });
    expect(() => decodeCursor('%%%')).toThrow(AppError);
  });

  test('toPage trims the extra row and emits a cursor', () => {
    const rows = [1, 2, 3].map((i) => ({ id: `id${i}`, created_at: new Date(2026, 0, i) }));
    const page = toPage(rows, 2);
    expect(page.data).toHaveLength(2);
    expect(decodeCursor(page.nextCursor).id).toBe('id2');
    expect(toPage(rows, 5).nextCursor).toBeNull();
  });
});

describe('config loader', () => {
  test('fails fast with a readable message', () => {
    expect(() => loadConfig(z.object({ PORT: z.coerce.number() }), { PORT: 'abc' })).toThrow(
      /Invalid environment configuration: PORT/,
    );
  });
});

describe('http helpers', () => {
  const app = createBaseApp({ logger });
  app.post('/v', validate({ body: z.object({ n: z.number() }) }), (req, res) => res.json(req.body));
  app.get('/boom', () => {
    throw errors.conflict('THING_CONFLICT', 'nope', { a: 1 });
  });
  app.get('/crash', () => {
    throw new Error('secret internals');
  });
  finalizeApp(app, logger);

  test('consistent error envelope with correlation id', async () => {
    const res = await request(app)
      .get('/boom')
      .set('X-Correlation-Id', '11111111-1111-4111-8111-111111111111');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'THING_CONFLICT',
        message: 'nope',
        details: { a: 1 },
        correlationId: '11111111-1111-4111-8111-111111111111',
      },
    });
    expect(res.headers['x-correlation-id']).toBe('11111111-1111-4111-8111-111111111111');
  });

  test('zod errors become 400 VALIDATION_ERROR', async () => {
    const res = await request(app).post('/v').send({ n: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.issues[0].path).toBe('n');
  });

  test('invalid JSON → 400, unknown route → 404, unexpected errors hide internals', async () => {
    expect(
      (await request(app).post('/v').set('Content-Type', 'application/json').send('{bad')).body.error.code,
    ).toBe('INVALID_JSON');
    expect((await request(app).get('/nope')).status).toBe(404);
    const crash = await request(app).get('/crash');
    expect(crash.status).toBe(500);
    expect(crash.body.error.message).toBe('Internal server error');
  });
});

describe('health', () => {
  test('readiness reflects checks and shutdown', async () => {
    const health = createHealth();
    let up = true;
    health.addCheck('db', async () => {
      if (!up) throw new Error('down');
    });
    const app = express().use(health.router());
    expect((await request(app).get('/health/ready')).status).toBe(200);
    up = false;
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks.db.status).toBe('down');
    up = true;
    health.setShuttingDown();
    expect((await request(app).get('/health/ready')).body.status).toBe('shutting_down');
    expect((await request(app).get('/health/live')).status).toBe(200);
  });
});
