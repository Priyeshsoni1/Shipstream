// Whole-system test: every service in one process (serverless mode), real Postgres/RabbitMQ/Redis,
// saga driven by the pump exactly as on Vercel. Covers the choreography end to end.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import amqp from 'amqplib';
import { createGateway } from '../../src/gateway.js';
import { startInfra, testEnv, uniqueName } from '../../../test-support/infra.js';

let gw;
const SERVICES = ['auth', 'inventory', 'orders', 'shipments', 'notifications'];

beforeAll(async () => {
  const infra = await startInfra();
  // Fresh broker state for the fixed per-service queue names.
  const conn = await amqp.connect(infra.amqpUrl);
  const ch = await conn.createChannel();
  for (const q of [
    'order-service',
    'inventory-service',
    'shipment-service',
    'notification-service',
    'carrier-simulator',
  ]) {
    await ch.deleteQueue(`${q}.events`).catch(() => {});
  }
  await conn.close();

  const env = testEnv(infra, 'unused', {
    SIM_STEP_MS: '50',
    SIM_FAILED_ATTEMPT_PCT: '0',
    SIM_DUPLICATE_PCT: '50',
    RATE_LIMIT_ENABLED: 'false',
  });
  for (const s of SERVICES) env[`${s.toUpperCase()}_DB_SCHEMA`] = uniqueName(s);
  gw = createGateway({ env, mode: 'serverless' });
  await gw.migrateAll({ seed: true });
});

afterAll(async () => {
  for (const c of gw.containers)
    if (c.knex) await c.knex.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [c.config.dbSchema]);
  await gw.close();
});

async function pumpUntil(check, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await gw.pump({ budgetMs: 1500 });
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('saga did not reach the expected state');
}

test('order → reserve → confirm → ship → deliver, entirely through events', async () => {
  const app = gw.app;
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'customer@shipstream.dev', password: 'Customer@12345' });
  const auth = `Bearer ${login.body.accessToken}`;

  // Seeded SKUs reach order-service through inventory.sku_upserted.
  const catalog = await request(app).get('/api/inventory/products?limit=50');
  const sku = catalog.body.data.flatMap((p) => p.skus).find((s) => s.code === 'TER-BTL-1L');
  const address = { name: 'Saga', line1: '1 Test St', city: 'Pune', state: 'MH', pincode: '411001' };

  const order = await pumpUntil(async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', auth)
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ skuId: sku.id, quantity: 2 }], shippingAddress: address });
    return res.status === 201 ? res.body : null;
  });

  const delivered = await pumpUntil(async () => {
    const res = await request(app).get(`/api/orders/${order.id}`).set('Authorization', auth);
    return res.body.status === 'DELIVERED' ? res.body : null;
  });
  expect(delivered.statusHistory.map((h) => h.to)).toEqual(['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED']);

  const reservation = await gw.containers[1].knex('reservations').where({ order_id: order.id }).first();
  await pumpUntil(
    async () =>
      (await gw.containers[1].knex('reservations').where({ order_id: order.id }).first()).status ===
      'COMMITTED',
  );
  expect(reservation).toBeTruthy();

  const notes = await pumpUntil(async () => {
    const res = await request(app).get('/api/notifications').set('Authorization', auth);
    const templates = new Set(
      res.body.data.filter((n) => n.payload.orderId === order.id).map((n) => n.template),
    );
    return templates.has('ORDER_CONFIRMED') &&
      templates.has('SHIPMENT_CREATED') &&
      templates.has('SHIPMENT_UPDATE')
      ? res.body.data
      : null;
  });
  expect(notes.length).toBeGreaterThanOrEqual(3);

  const status = await request(app).get('/api/system/status');
  expect(status.body.ok).toBe(true);
});
