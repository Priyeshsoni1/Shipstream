import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createLogger, finalizeApp } from '@shipstream/common';
import { authenticate, requireRole, signAccessToken, verifyAccessToken } from '../../src/index.js';

const secret = 'unit-test-secret-unit-test-secret-1234';
const user = { id: 'a0000000-0000-4000-8000-000000000009', email: 'u@x.io', role: 'CUSTOMER', name: 'U' };
const logger = createLogger({ service: 'test', level: 'silent' });

const app = finalizeApp(
  express()
    .get('/me', authenticate({ secret }), (req, res) => res.json(req.user))
    .get('/admin', authenticate({ secret }), requireRole('ADMIN'), (_req, res) => res.json({ ok: true })),
  logger,
);

describe('JWT auth middleware', () => {
  test('sign → verify round trip', () => {
    expect(verifyAccessToken(signAccessToken(user, { secret }), { secret })).toEqual(user);
  });

  test('valid token sets req.user', async () => {
    const res = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${signAccessToken(user, { secret })}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(user.id);
  });

  test.each([
    [undefined, 'AUTH_MISSING_TOKEN'],
    ['Token abc', 'AUTH_MALFORMED_HEADER'],
    ['Bearer not-a-jwt', 'AUTH_INVALID_TOKEN'],
    [
      `Bearer ${signAccessToken(user, { secret: 'another-secret-another-secret-12345' })}`,
      'AUTH_INVALID_TOKEN',
    ],
  ])('rejects %s', async (header, code) => {
    const req = request(app).get('/me');
    if (header) req.set('Authorization', header);
    const res = await req;
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(code);
  });

  test('expired tokens get a distinct code (client refreshes)', async () => {
    const expired = jwt.sign({ role: 'CUSTOMER' }, secret, {
      subject: user.id,
      issuer: 'shipstream-auth',
      expiresIn: -10,
    });
    const res = await request(app).get('/me').set('Authorization', `Bearer ${expired}`);
    expect(res.body.error.code).toBe('AUTH_TOKEN_EXPIRED');
  });

  test('requireRole enforces RBAC', async () => {
    const res = await request(app)
      .get('/admin')
      .set('Authorization', `Bearer ${signAccessToken(user, { secret })}`);
    expect(res.status).toBe(403);
    const admin = signAccessToken({ ...user, role: 'ADMIN' }, { secret });
    expect((await request(app).get('/admin').set('Authorization', `Bearer ${admin}`)).status).toBe(200);
  });
});
