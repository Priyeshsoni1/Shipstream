import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { signAccessToken } from '@shipstream/auth-middleware';
import { createOrderContainer, loadOrderConfig } from '../../src/container.js';
import { startInfra, testEnv, uniqueName } from '../../../../test-support/infra.js';

let c;
const merchantId = randomUUID();
const skuId = randomUUID();
const customer = { id: randomUUID(), email: 'c@test.io', role: 'CUSTOMER', name: 'C' };
const other = { id: randomUUID(), email: 'o@test.io', role: 'CUSTOMER', name: 'O' };
const bearer = (u) => `Bearer ${signAccessToken(u, { secret: c.config.jwtSecret })}`;
const address = { name: 'C', line1: '1 Road', city: 'Pune', state: 'MH', pincode: '411001' };
const body = (qty = 2) => ({ items: [{ skuId, quantity: qty }], shippingAddress: address });
const place = (b, key = randomUUID(), u = customer) =>
  request(c.app).post('/').set('Authorization', bearer(u)).set('Idempotency-Key', key).send(b);

beforeAll(async () => {
  const infra = await startInfra();
  c = createOrderContainer(loadOrderConfig(testEnv(infra, uniqueName('ord'))));
  await c.migrate();
  await c.knex('sku_catalog').insert({
    sku_id: skuId,
    product_id: randomUUID(),
    merchant_id: merchantId,
    code: 'TEST-1',
    product_name: 'Test product',
    price: '199.99',
    currency: 'INR',
  });
});
afterAll(async () => {
  await c.knex.raw('DROP SCHEMA ?? CASCADE', [c.config.dbSchema]);
  await c.close();
});

describe('POST / (create order)', () => {
  test('prices from the local catalog and writes order + outbox event atomically', async () => {
    const res = await place(body(3));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'PENDING', totalAmount: '599.97', merchantId });
    const [evt] = await c.knex('outbox').where({ aggregate_id: res.body.id });
    expect(evt.event_type).toBe('order.created');
    expect(evt.payload.items[0]).toEqual({ skuId, quantity: 3, unitPrice: '199.99' });
  });

  test('Idempotency-Key: replay, body mismatch, missing/invalid key', async () => {
    const key = randomUUID();
    const a = await place(body(), key);
    const b = await place(body(), key);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect((await c.knex('orders').where({ id: a.body.id })).length).toBe(1);

    expect((await place(body(5), key)).status).toBe(422);
    expect(
      (await request(c.app).post('/').set('Authorization', bearer(customer)).send(body())).body.error.code,
    ).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await place(body(), 'not-a-uuid')).body.error.code).toBe('IDEMPOTENCY_KEY_INVALID');
    // Keys are per user: another user may reuse the same key value.
    expect((await place(body(), key, other)).status).toBe(201);
  });

  test('concurrent requests with one key create exactly one order', async () => {
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 8 }, () => place(body(), key)));
    const created = results.filter((r) => r.status === 201);
    const inProgress = results.filter((r) => r.status === 409);
    expect(created.length + inProgress.length).toBe(8);
    expect(new Set(created.map((r) => r.body.id)).size).toBe(1);
  });

  test('business rejections are stored and replayed too', async () => {
    const key = randomUUID();
    const bad = { items: [{ skuId: randomUUID(), quantity: 1 }], shippingAddress: address };
    const first = await place(bad, key);
    expect(first.status).toBe(422);
    expect(first.body.error.code).toBe('ORDER_UNKNOWN_SKU');
    const again = await place(bad, key);
    expect(again.status).toBe(422);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });
});

describe('state machine via API and saga handlers', () => {
  test('cancel PENDING → CANCELLED; cancelling again → 409', async () => {
    const { body: order } = await place(body());
    const cancel = await request(c.app)
      .post(`/${order.id}/cancel`)
      .set('Authorization', bearer(customer))
      .send({ reason: 'test cancel' });
    expect(cancel.body.status).toBe('CANCELLED');
    const again = await request(c.app)
      .post(`/${order.id}/cancel`)
      .set('Authorization', bearer(customer))
      .send({ reason: 'test cancel' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ORDER_INVALID_TRANSITION');
  });

  test('RBAC: customers see only their own orders', async () => {
    const { body: order } = await place(body());
    expect((await request(c.app).get(`/${order.id}`).set('Authorization', bearer(other))).status).toBe(404);
    const merchant = { id: merchantId, email: 'm@test.io', role: 'MERCHANT', name: 'M' };
    expect((await request(c.app).get(`/${order.id}`).set('Authorization', bearer(merchant))).status).toBe(
      200,
    );
    const list = await request(c.app).get('/?limit=100').set('Authorization', bearer(other));
    expect(list.body.data.every((o) => o.customerId === other.id)).toBe(true);
  });

  test('full happy path through handlers, with a duplicate event', async () => {
    const { body: order } = await place(body());
    const reserved = {
      eventId: randomUUID(),
      eventType: 'inventory.reserved',
      correlationId: randomUUID(),
      payload: {
        orderId: order.id,
        reservationId: randomUUID(),
        lines: [{ skuId, warehouseId: randomUUID(), quantity: 2 }],
      },
    };
    const handlers = c.messaging.consumer;
    expect(handlers).toBeTruthy();
    const { createOrderHandlers } = await import('../../src/consumers/handlers.js');
    const h = createOrderHandlers({ knex: c.knex, orderService: c.orderService, logger: c.logger });

    await h['inventory.reserved'](reserved);
    await h['inventory.reserved'](reserved); // redelivery
    const status = (s) => ({
      eventId: randomUUID(),
      eventType: 'shipment.status_changed',
      correlationId: randomUUID(),
      payload: { orderId: order.id, toStatus: s, occurredAt: new Date().toISOString() },
    });
    await h['shipment.status_changed'](status('PICKED_UP'));
    await h['shipment.status_changed'](status('DELIVERED'));

    const res = await request(c.app).get(`/${order.id}`).set('Authorization', bearer(customer));
    expect(res.body.status).toBe('DELIVERED');
    expect(res.body.statusHistory.map((x) => x.to)).toEqual(['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED']);
    const types = (await c.knex('outbox').where({ aggregate_id: order.id }).orderBy('created_at')).map(
      (r) => r.event_type,
    );
    expect(types).toEqual(['order.created', 'order.confirmed', 'order.delivered']);
  });

  test('keyset pagination returns every order exactly once', async () => {
    const u = { id: randomUUID(), email: 'p@test.io', role: 'CUSTOMER', name: 'P' };
    for (let i = 0; i < 7; i += 1) await place(body(1), randomUUID(), u);
    const seen = [];
    let cursor;
    do {
      const res = await request(c.app)
        .get(`/?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
        .set('Authorization', bearer(u));
      seen.push(...res.body.data.map((o) => o.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });
});
