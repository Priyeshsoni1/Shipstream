import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { signAccessToken } from '@shipstream/auth-middleware';
import { handleOnce } from '@shipstream/messaging';
import { createInventoryContainer, loadInventoryConfig } from '../../src/container.js';
import { startInfra, testEnv, uniqueName } from '../../../../test-support/infra.js';

let c;
let infra;
const merchant = { id: randomUUID(), email: 'm@test.io', role: 'MERCHANT', name: 'M' };
const token = () => signAccessToken(merchant, { secret: c.config.jwtSecret });

const orderCreated = (skuLines) => ({
  eventId: randomUUID(),
  eventType: 'order.created',
  correlationId: randomUUID(),
  payload: { orderId: randomUUID(), items: skuLines },
});

beforeAll(async () => {
  infra = await startInfra();
  c = createInventoryContainer(loadInventoryConfig(testEnv(infra, uniqueName('inv'))));
  await c.migrate();
});

afterAll(async () => {
  await c.knex.raw('DROP SCHEMA ?? CASCADE', [c.config.dbSchema]);
  await c.messaging.stop();
  await c.close();
});

async function setupSku(available, warehouses = 1) {
  const res = await request(c.app)
    .post('/products')
    .set('Authorization', `Bearer ${token()}`)
    .send({
      name: `Widget ${randomUUID().slice(0, 6)}`,
      price: '100.00',
      skus: [{ code: `W-${randomUUID().slice(0, 8).toUpperCase()}` }],
    });
  expect(res.status).toBe(201);
  const skuId = res.body.skus[0].id;
  for (let i = 0; i < warehouses; i += 1) {
    const wh = await c.catalogService.createWarehouse({ name: `WH ${i}`, city: 'Pune', pincode: '411001' });
    await c.knex('stock').insert({ sku_id: skuId, warehouse_id: wh.id, available, reserved: 0 });
  }
  return skuId;
}

describe('concurrency-safe stock reservation', () => {
  test('50 concurrent orders for a SKU with stock 10 → exactly 10 reserved, stock never negative', async () => {
    const skuId = await setupSku(10);
    const events = Array.from({ length: 50 }, () => orderCreated([{ skuId, quantity: 1 }]));

    const results = await Promise.all(
      events.map((e) =>
        handleOnce(c.knex, e, (trx) => c.reservationService.reserveForOrder(trx, e)).then(
          (r) => r.result.status,
        ),
      ),
    );

    expect(results.filter((s) => s === 'reserved')).toHaveLength(10);
    expect(results.filter((s) => s === 'rejected')).toHaveLength(40);
    const [row] = await c.knex('stock').where({ sku_id: skuId });
    expect(row).toMatchObject({ available: 0, reserved: 10 });
    expect(
      await c
        .knex('reservations')
        .count({ n: '*' })
        .whereIn(
          'order_id',
          events.map((e) => e.payload.orderId),
        ),
    ).toEqual([{ n: 10 }]);

    const outcomes = await c.knex('outbox').select('event_type').count({ n: '*' }).groupBy('event_type');
    const byType = Object.fromEntries(outcomes.map((o) => [o.event_type, o.n]));
    expect(byType['inventory.reserved']).toBe(10);
    expect(byType['inventory.rejected']).toBe(40);
  });

  test('multi-line orders are all-or-nothing and lock rows in a consistent order (no deadlocks)', async () => {
    const a = await setupSku(5);
    const b = await setupSku(5);
    // Half the orders list (a, b), half (b, a): without sorted locking this pattern deadlocks.
    const events = Array.from({ length: 20 }, (_, i) =>
      orderCreated(
        i % 2
          ? [
              { skuId: a, quantity: 1 },
              { skuId: b, quantity: 1 },
            ]
          : [
              { skuId: b, quantity: 1 },
              { skuId: a, quantity: 1 },
            ],
      ),
    );
    const results = await Promise.all(
      events.map((e) => handleOnce(c.knex, e, (trx) => c.reservationService.reserveForOrder(trx, e))),
    );
    expect(results.filter((r) => r.result.status === 'reserved')).toHaveLength(5);
    const rows = await c.knex('stock').whereIn('sku_id', [a, b]);
    for (const r of rows) expect(r).toMatchObject({ available: 0, reserved: 5 });
  });

  test('release and commit are idempotent', async () => {
    const skuId = await setupSku(3);
    const created = orderCreated([{ skuId, quantity: 2 }]);
    await handleOnce(c.knex, created, (trx) => c.reservationService.reserveForOrder(trx, created));
    const cancelled = { ...created, eventId: randomUUID(), payload: { orderId: created.payload.orderId } };

    await c.knex.transaction((trx) => c.reservationService.releaseForOrder(trx, cancelled, 'test'));
    await c.knex.transaction((trx) => c.reservationService.releaseForOrder(trx, cancelled, 'test'));
    await c.knex.transaction((trx) => c.reservationService.commitForOrder(trx, cancelled));

    const [row] = await c.knex('stock').where({ sku_id: skuId });
    expect(row).toMatchObject({ available: 3, reserved: 0 });
    expect((await c.reservationService.getForOrder(created.payload.orderId)).status).toBe('RELEASED');
  });
});

describe('catalog API', () => {
  test('cached catalog: MISS then HIT, invalidated by a write', async () => {
    await setupSku(1);
    const first = await request(c.app).get('/products?limit=5');
    expect(first.status).toBe(200);
    const second = await request(c.app).get('/products?limit=5');
    expect(second.headers['x-cache']).toBe('HIT');
    await setupSku(1);
    expect((await request(c.app).get('/products?limit=5')).headers['x-cache']).toBe('MISS');
  });

  test('merchants cannot modify other merchants’ products', async () => {
    const skuId = await setupSku(1);
    const [sku] = await c.knex('skus').where({ id: skuId });
    const other = signAccessToken({ ...merchant, id: randomUUID() }, { secret: c.config.jwtSecret });
    const res = await request(c.app)
      .patch(`/products/${sku.product_id}`)
      .set('Authorization', `Bearer ${other}`)
      .send({ price: '1.00' });
    expect(res.status).toBe(403);
  });

  test('validation and auth errors', async () => {
    expect((await request(c.app).post('/products').send({})).status).toBe(401);
    const bad = await request(c.app)
      .post('/products')
      .set('Authorization', `Bearer ${token()}`)
      .send({ name: 'x', price: '-1' });
    expect(bad.status).toBe(400);
  });
});
