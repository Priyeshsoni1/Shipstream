import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { signAccessToken } from '@shipstream/auth-middleware';
import { createNotificationContainer, loadNotificationConfig } from '../../src/container.js';
import { createNotificationHandlers } from '../../src/consumers/handlers.js';
import { startInfra, testEnv, uniqueName } from '../../../../test-support/infra.js';

let c;
let failNext = 0;
const sent = [];
const mailer = {
  async send(msg) {
    if (failNext > 0) {
      failNext -= 1;
      throw new Error('SMTP 421 try later');
    }
    sent.push(msg);
    return { messageId: randomUUID(), previewUrl: 'https://ethereal.email/message/test' };
  },
};

const customer = { id: randomUUID(), email: 'n@test.io', role: 'CUSTOMER', name: 'N' };
const bearer = (u) => `Bearer ${signAccessToken(u, { secret: c.config.jwtSecret })}`;
const event = (eventType, payload) => ({
  eventId: randomUUID(),
  eventType,
  correlationId: randomUUID(),
  payload,
});

let handlers;
beforeAll(async () => {
  const infra = await startInfra();
  c = createNotificationContainer(
    loadNotificationConfig(testEnv(infra, uniqueName('ntf'), { MAX_SEND_ATTEMPTS: '2' })),
    { mailer },
  );
  await c.migrate();
  handlers = createNotificationHandlers({
    knex: c.knex,
    notificationService: c.notificationService,
    logger: c.logger,
  });
});
afterAll(async () => {
  await c.knex.raw('DROP SCHEMA ?? CASCADE', [c.config.dbSchema]);
  await c.close();
});

describe('notification-service', () => {
  test('records one notification per event (idempotent) and sends it', async () => {
    const e = event('shipment.created', {
      shipmentId: randomUUID(),
      orderId: randomUUID(),
      trackingNumber: 'SS0123456789',
      carrier: 'ShipStream Express',
      customerId: customer.id,
      customerEmail: customer.email,
    });
    await handlers['shipment.created'](e);
    await handlers['shipment.created'](e);
    expect(await c.knex('notifications').where({ source_event_id: e.eventId })).toHaveLength(1);

    const result = await c.notificationService.sendDue();
    expect(result.sent).toBe(1);
    expect(sent.at(-1)).toMatchObject({ to: customer.email, subject: 'Shipment SS0123456789 created' });

    const list = await request(c.app).get('/').set('Authorization', bearer(customer));
    expect(list.body.data[0]).toMatchObject({
      status: 'SENT',
      template: 'SHIPMENT_CREATED',
      previewUrl: expect.any(String),
    });
    const one = await request(c.app).get(`/${list.body.data[0].id}`).set('Authorization', bearer(customer));
    expect(one.body.html).toContain('SS0123456789');

    const stranger = { ...customer, id: randomUUID() };
    expect(
      (await request(c.app).get(`/${list.body.data[0].id}`).set('Authorization', bearer(stranger))).status,
    ).toBe(404);
  });

  test('failed sends are retried with backoff and marked FAILED after max attempts', async () => {
    const e = event('order.cancelled', {
      orderId: randomUUID(),
      customerId: customer.id,
      customerEmail: customer.email,
      previousStatus: 'PENDING',
      reason: 'Insufficient stock',
    });
    await handlers['order.cancelled'](e);
    failNext = 5;
    expect((await c.notificationService.sendDue()).failed).toBe(1);
    let row = await c.knex('notifications').where({ source_event_id: e.eventId }).first();
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now());

    await c.knex('notifications').where({ id: row.id }).update({ next_attempt_at: c.knex.fn.now() });
    await c.notificationService.sendDue();
    row = await c.knex('notifications').where({ id: row.id }).first();
    expect(row).toMatchObject({ status: 'FAILED', attempts: 2, last_error: 'SMTP 421 try later' });
    failNext = 0;
  });

  test('compensating cancellations and events without an email are not sent', async () => {
    const comp = event('order.cancelled', {
      orderId: randomUUID(),
      customerId: customer.id,
      previousStatus: 'CANCELLED',
      reason: 'x',
      compensating: true,
    });
    await handlers['order.cancelled'](comp);
    expect(await c.knex('notifications').where({ source_event_id: comp.eventId })).toHaveLength(0);

    const noEmail = event('order.confirmed', {
      orderId: randomUUID(),
      customerId: customer.id,
      customerEmail: null,
      items: [{ quantity: 1 }],
      totalAmount: '10.00',
      currency: 'INR',
      shippingAddress: { city: 'X', state: 'Y' },
    });
    await handlers['order.confirmed'](noEmail);
    expect((await c.knex('notifications').where({ source_event_id: noEmail.eventId }).first()).status).toBe(
      'FAILED',
    );
  });

  test('admin can list everyone’s notifications', async () => {
    const admin = { id: randomUUID(), email: 'a@test.io', role: 'ADMIN', name: 'A' };
    const res = await request(c.app).get('/?scope=all').set('Authorization', bearer(admin));
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
  });
});
