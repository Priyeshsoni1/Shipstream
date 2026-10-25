import { randomUUID } from 'node:crypto';
import { buildEvent, ContractError, EVENTS, parseEvent, validatePayload } from '../../src/index.js';

const address = { name: 'A', line1: 'Street 1', city: 'Pune', state: 'MH', pincode: '411001' };
const created = () => ({
  orderId: randomUUID(),
  customerId: randomUUID(),
  customerEmail: 'a@b.co',
  merchantId: randomUUID(),
  items: [{ skuId: randomUUID(), quantity: 2, unitPrice: '10.50' }],
  totalAmount: '21.00',
  currency: 'INR',
  shippingAddress: address,
});

describe('event contracts', () => {
  test('buildEvent produces a valid envelope', () => {
    const e = buildEvent({
      eventType: EVENTS.ORDER_CREATED,
      payload: created(),
      producer: 'order-service',
      correlationId: 'c-1',
    });
    expect(e).toMatchObject({
      eventType: 'order.created',
      eventVersion: 1,
      producer: 'order-service',
      correlationId: 'c-1',
    });
    expect(() => parseEvent(JSON.parse(JSON.stringify(e)))).not.toThrow();
  });

  test('producer-side validation rejects a bad payload', () => {
    expect(() =>
      buildEvent({
        eventType: EVENTS.ORDER_CREATED,
        payload: { ...created(), totalAmount: 'abc' },
        producer: 'x',
      }),
    ).toThrow(ContractError);
  });

  test('consumer-side validation rejects unknown event types and broken envelopes', () => {
    expect(() => parseEvent({ eventType: 'order.exploded' })).toThrow(ContractError);
    const e = buildEvent({ eventType: EVENTS.ORDER_CREATED, payload: created(), producer: 'x' });
    expect(() => parseEvent({ ...e, payload: { orderId: 'nope' } })).toThrow(/Invalid order.created payload/);
  });

  test('contract errors are marked non-retryable', () => {
    try {
      validatePayload(EVENTS.INVENTORY_RESERVED, {});
    } catch (err) {
      expect(err.nonRetryable).toBe(true);
    }
  });

  test('shipment.status_changed requires a known status', () => {
    const payload = {
      shipmentId: randomUUID(),
      orderId: randomUUID(),
      trackingNumber: 'SS0123456789',
      customerId: randomUUID(),
      fromStatus: 'CREATED',
      toStatus: 'TELEPORTED',
      seq: 1,
      occurredAt: new Date().toISOString(),
    };
    expect(() => validatePayload(EVENTS.SHIPMENT_STATUS_CHANGED, payload)).toThrow(ContractError);
    expect(() =>
      validatePayload(EVENTS.SHIPMENT_STATUS_CHANGED, { ...payload, toStatus: 'PICKED_UP' }),
    ).not.toThrow();
  });
});
