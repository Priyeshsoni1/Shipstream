import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { handleOnce } from '@shipstream/messaging';
import { createShipmentContainer, loadShipmentConfig } from '../../src/container.js';
import { signPayload } from '../../src/domain/webhookSignature.js';
import { startInfra, testEnv, uniqueName } from '../../../../test-support/infra.js';

let c;
let tn;
let orderId;

const send = (body, { secret = c.config.webhookSecret, tamper = false } = {}) => {
  const raw = JSON.stringify(body);
  const sig = signPayload(raw, secret);
  return request(c.app)
    .post('/webhooks/carrier')
    .set('Content-Type', 'application/json')
    .set('X-Signature', sig)
    .send(tamper ? raw.replace('"seq":', '"seq": ') : raw);
};
const update = (status, seq, extra = {}) => ({
  eventId: `evt_${randomUUID()}`,
  trackingNumber: tn,
  status,
  seq,
  location: 'Hub',
  occurredAt: new Date().toISOString(),
  sentAt: new Date().toISOString(),
  ...extra,
});

beforeAll(async () => {
  const infra = await startInfra();
  c = createShipmentContainer(loadShipmentConfig(testEnv(infra, uniqueName('shp'))));
  await c.migrate();
  orderId = randomUUID();
  const confirmed = {
    eventId: randomUUID(),
    eventType: 'order.confirmed',
    correlationId: randomUUID(),
    payload: {
      orderId,
      customerId: randomUUID(),
      customerEmail: 'c@test.io',
      merchantId: randomUUID(),
      reservationId: randomUUID(),
      originWarehouseId: randomUUID(),
      shippingAddress: { name: 'C', line1: 'x', city: 'Pune', state: 'MH', pincode: '411001' },
    },
  };
  const { result } = await handleOnce(c.knex, confirmed, (trx) =>
    c.shipmentService.createForOrder(trx, confirmed),
  );
  tn = result.trackingNumber;
  // creating twice for the same order is a no-op
  const again = { ...confirmed, eventId: randomUUID() };
  expect(
    (await handleOnce(c.knex, again, (trx) => c.shipmentService.createForOrder(trx, again))).result.status,
  ).toBe('exists');
});
afterAll(async () => {
  await c.knex.raw('DROP SCHEMA ?? CASCADE', [c.config.dbSchema]);
  await c.close();
});

describe('carrier webhooks', () => {
  test('signature and freshness are enforced', async () => {
    expect((await send(update('PICKED_UP', 1), { secret: 'wrong-secret-wrong' })).status).toBe(401);
    expect((await send(update('PICKED_UP', 1), { tamper: true })).body.error.code).toBe(
      'WEBHOOK_INVALID_SIGNATURE',
    );
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    expect((await send(update('PICKED_UP', 1, { sentAt: old }))).body.error.code).toBe('WEBHOOK_EXPIRED');
  });

  test('apply, dedupe by carrier event id, ignore stale sequence, accept forward jumps', async () => {
    const picked = update('PICKED_UP', 1);
    expect((await send(picked)).body.outcome).toBe('applied');
    expect((await send({ ...picked, sentAt: new Date().toISOString() })).body.outcome).toBe('duplicate');

    // seq 3 arrives before seq 2 (lost/delayed webhook): accepted as a forward jump…
    expect((await send(update('OUT_FOR_DELIVERY', 3))).body).toMatchObject({
      outcome: 'applied',
      reason: 'FORWARD_JUMP',
    });
    // …and the late seq 2 is ignored instead of moving the parcel backwards.
    expect((await send(update('IN_TRANSIT', 2))).body).toMatchObject({
      outcome: 'ignored',
      reason: 'STALE_SEQUENCE',
    });

    const shipment = await c.knex('shipments').where({ tracking_number: tn }).first();
    expect(shipment).toMatchObject({ status: 'OUT_FOR_DELIVERY', last_event_seq: 3 });
    const events = await c
      .knex('outbox')
      .where({ event_type: 'shipment.status_changed', aggregate_id: shipment.id });
    expect(events).toHaveLength(2);
  });

  test('public tracking is cached and invalidated when the status changes', async () => {
    const a = await request(c.app).get(`/track/${tn.toLowerCase()}`);
    expect(a.status).toBe(200);
    expect(a.body.destination).toEqual({ city: 'Pune', state: 'MH', pincode: '411001' });
    expect(a.body.customerEmail).toBeUndefined();
    await new Promise((r) => setTimeout(r, 30));
    expect((await request(c.app).get(`/track/${tn}`)).headers['x-cache']).toBe('HIT');

    await send(update('DELIVERED', 4));
    const after = await request(c.app).get(`/track/${tn}`);
    expect(after.headers['x-cache']).toBe('MISS');
    expect(after.body.status).toBe('DELIVERED');
    expect((await send(update('RTO', 5))).body).toMatchObject({
      outcome: 'ignored',
      reason: 'SHIPMENT_TERMINAL',
    });
    expect((await request(c.app).get('/track/SS0000000000')).status).toBe(404);
    expect((await request(c.app).get('/track/nope')).status).toBe(400);
  });

  test('cancellation before pickup cancels the shipment; late order.confirmed is ignored', async () => {
    const lateOrder = randomUUID();
    const cancelled = {
      eventId: randomUUID(),
      eventType: 'order.cancelled',
      correlationId: randomUUID(),
      payload: { orderId: lateOrder },
    };
    await handleOnce(c.knex, cancelled, (trx) => c.shipmentService.cancelForOrder(trx, cancelled));
    const confirmed = {
      eventId: randomUUID(),
      correlationId: randomUUID(),
      payload: {
        orderId: lateOrder,
        customerId: randomUUID(),
        merchantId: randomUUID(),
        originWarehouseId: randomUUID(),
        shippingAddress: { city: 'X', state: 'Y', pincode: '111111' },
      },
    };
    const res = await c.knex.transaction((trx) => c.shipmentService.createForOrder(trx, confirmed));
    expect(res.status).toBe('order_cancelled');
  });
});
