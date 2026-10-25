import { z } from 'zod';
import { EVENTS, SHIPMENT_STATUS } from './events.js';

const uuid = z.string().uuid();
const money = z.string().regex(/^\d+(\.\d{1,2})?$/, 'must be a decimal string like "199.00"');
const email = z.string().email().nullable().optional();

export const addressSchema = z.object({
  name: z.string().min(1).max(120),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1).max(80),
  state: z.string().min(1).max(80),
  pincode: z.string().regex(/^\d{6}$/, 'must be a 6 digit pincode'),
  phone: z.string().min(8).max(15).optional(),
});

const orderItem = z.object({ skuId: uuid, quantity: z.number().int().positive(), unitPrice: money });
const reservedLine = z.object({ skuId: uuid, warehouseId: uuid, quantity: z.number().int().positive() });
const shipmentStatus = z.enum(Object.values(SHIPMENT_STATUS));

/** Payload schema per event type. Producers validate before writing to the outbox, consumers on receipt. */
export const payloadSchemas = {
  [EVENTS.ORDER_CREATED]: z.object({
    orderId: uuid,
    customerId: uuid,
    customerEmail: email,
    merchantId: uuid,
    items: z.array(orderItem).min(1),
    totalAmount: money,
    currency: z.string().length(3),
    shippingAddress: addressSchema,
  }),
  [EVENTS.ORDER_CONFIRMED]: z.object({
    orderId: uuid,
    customerId: uuid,
    customerEmail: email,
    merchantId: uuid,
    reservationId: uuid,
    originWarehouseId: uuid,
    items: z.array(orderItem).min(1),
    totalAmount: money,
    currency: z.string().length(3),
    shippingAddress: addressSchema,
  }),
  [EVENTS.ORDER_CANCELLED]: z.object({
    orderId: uuid,
    customerId: uuid,
    customerEmail: email,
    previousStatus: z.string(),
    reason: z.string().max(500),
    // true when re-emitted only to compensate (e.g. a reservation arrived after cancellation)
    compensating: z.boolean().optional(),
  }),
  [EVENTS.ORDER_DELIVERED]: z.object({ orderId: uuid, customerId: uuid, deliveredAt: z.string().datetime() }),
  [EVENTS.ORDER_RETURNED]: z.object({ orderId: uuid, customerId: uuid, reason: z.string().max(500) }),
  [EVENTS.INVENTORY_RESERVED]: z.object({
    orderId: uuid,
    reservationId: uuid,
    lines: z.array(reservedLine).min(1),
  }),
  [EVENTS.INVENTORY_REJECTED]: z.object({
    orderId: uuid,
    reason: z.string(),
    insufficient: z.array(
      z.object({ skuId: uuid, requested: z.number().int(), available: z.number().int() }),
    ),
  }),
  [EVENTS.INVENTORY_RELEASED]: z.object({ orderId: uuid, reservationId: uuid, reason: z.string() }),
  [EVENTS.INVENTORY_SKU_UPSERTED]: z.object({
    skuId: uuid,
    productId: uuid,
    merchantId: uuid,
    code: z.string(),
    productName: z.string(),
    price: money,
    currency: z.string().length(3),
  }),
  [EVENTS.SHIPMENT_CREATED]: z.object({
    shipmentId: uuid,
    orderId: uuid,
    trackingNumber: z.string(),
    carrier: z.string(),
    customerId: uuid,
    customerEmail: email,
    originWarehouseId: uuid,
  }),
  [EVENTS.SHIPMENT_STATUS_CHANGED]: z.object({
    shipmentId: uuid,
    orderId: uuid,
    trackingNumber: z.string(),
    customerId: uuid,
    customerEmail: email,
    fromStatus: shipmentStatus,
    toStatus: shipmentStatus,
    seq: z.number().int().nonnegative(),
    location: z.string().nullable().optional(),
    occurredAt: z.string().datetime(),
  }),
  [EVENTS.SHIPMENT_CANCELLED]: z.object({ shipmentId: uuid, orderId: uuid, trackingNumber: z.string() }),
};

export const envelopeSchema = z.object({
  eventId: uuid,
  eventType: z.enum(Object.values(EVENTS)),
  eventVersion: z.number().int().positive(),
  occurredAt: z.string().datetime(),
  correlationId: z.string().min(1),
  producer: z.string().min(1),
  payload: z.record(z.unknown()),
});
