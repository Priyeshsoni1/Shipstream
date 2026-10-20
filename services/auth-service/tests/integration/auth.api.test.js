import request from 'supertest';
import { createAuthContainer, loadAuthConfig } from '../../src/container.js';
import { startInfra, testEnv, uniqueName } from '../../../../test-support/infra.js';

let c;
beforeAll(async () => {
  const infra = await startInfra();
  c = createAuthContainer(
    loadAuthConfig(
      testEnv(infra, uniqueName('auth'), { LOGIN_RATE_LIMIT_PER_MIN: '1000', BCRYPT_ROUNDS: '4' }),
    ),
  );
  await c.migrate({ seed: true });
});
afterAll(async () => {
  await c.knex.raw('DROP SCHEMA ?? CASCADE', [c.config.dbSchema]);
  await c.close();
});

const email = () => `${uniqueName('u')}@test.io`;

describe('auth API', () => {
  test('register → me → refresh rotation → reuse detection → logout', async () => {
    const reg = await request(c.app)
      .post('/register')
      .send({ email: email(), password: 'Passw0rd!', name: 'Tess' });
    expect(reg.status).toBe(201);
    expect(reg.body.user.role).toBe('CUSTOMER');
    expect(reg.body.expiresIn).toBe(900);

    const me = await request(c.app).get('/me').set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(me.body.user.name).toBe('Tess');

    const r1 = await request(c.app).post('/refresh').send({ refreshToken: reg.body.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(reg.body.refreshToken);

    // The old token was rotated: presenting it again is treated as theft and kills the family.
    const reuse = await request(c.app).post('/refresh').send({ refreshToken: reg.body.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('AUTH_REFRESH_REUSED');
    const afterReuse = await request(c.app).post('/refresh').send({ refreshToken: r1.body.refreshToken });
    expect(afterReuse.status).toBe(401);

    const login = await request(c.app)
      .post('/login')
      .send({ email: reg.body.user.email, password: 'Passw0rd!' });
    expect(
      (await request(c.app).post('/logout').send({ refreshToken: login.body.refreshToken })).status,
    ).toBe(204);
    expect(
      (await request(c.app).post('/refresh').send({ refreshToken: login.body.refreshToken })).status,
    ).toBe(401);
  });

  test('duplicate email, bad credentials and seeded demo users', async () => {
    const e = email();
    await request(c.app).post('/register').send({ email: e, password: 'Passw0rd!', name: 'A' });
    expect(
      (
        await request(c.app)
          .post('/register')
          .send({ email: e.toUpperCase(), password: 'Passw0rd!', name: 'B' })
      ).body.error.code,
    ).toBe('AUTH_EMAIL_TAKEN');
    expect((await request(c.app).post('/login').send({ email: e, password: 'wrong' })).status).toBe(401);
    expect(
      (await request(c.app).post('/login').send({ email: 'nobody@test.io', password: 'x' })).body.error.code,
    ).toBe('AUTH_INVALID_CREDENTIALS');
    const admin = await request(c.app)
      .post('/login')
      .send({ email: 'admin@shipstream.dev', password: 'Admin@12345' });
    expect(admin.body.user.role).toBe('ADMIN');
  });

  test('concurrent refreshes of the same token: exactly one wins', async () => {
    const reg = await request(c.app)
      .post('/register')
      .send({ email: email(), password: 'Passw0rd!', name: 'R' });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(c.app).post('/refresh').send({ refreshToken: reg.body.refreshToken }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });
});

describe('login rate limit', () => {
  test('returns 429 with Retry-After after the per-IP limit', async () => {
    const infra = await startInfra();
    const limited = createAuthContainer(
      loadAuthConfig(
        testEnv(infra, c.config.dbSchema, { LOGIN_RATE_LIMIT_PER_MIN: '3', BCRYPT_ROUNDS: '4' }),
      ),
    );
    const ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const attempt = () =>
      request(limited.app).post('/login').set('X-Forwarded-For', ip).send({ email: 'a@b.co', password: 'x' });
    for (let i = 0; i < 3; i += 1) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    await limited.close();
  });
});
