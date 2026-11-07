import { randomUUID } from 'node:crypto';
import { errors, getCorrelationId } from '@shipstream/common';
import { buildEvent, EVENTS, SHIPMENT_STATUS as S } from '@shipstream/contracts';
import { addToOutbox } from '@shipstream/messaging';
import { cacheAside, invalidate } from '@shipstream/cache';
import { resolveCarrierUpdate } from '../domain/shipmentStateMachine.js';
import { generateTrackingNumber } from '../domain/trackingNumber.js';

const SERVICE = 'shipment-service';
export const trackingKey = (tn) => `track:${tn}`;

const toShipmentDto = (s, events) => ({
  id: s.id,
  orderId: s.order_id,
  trackingNumber: s.tracking_number,
  carrier: s.carrier,
  status: s.status,
  lastEventSeq: s.last_event_seq,
  originWarehouseId: s.origin_warehouse_id,
  destination: s.destination,
  customerId: s.customer_id,
  merchantId: s.merchant_id,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
  ...(events
    ? {
        events: events.map((e) => ({
          status: e.status,
          location: e.location,
          seq: e.seq,
          occurredAt: e.occurred_at,
        })),
      }
    : {}),
});

/** Public tracking view: no PII beyond the destination city. */
const toTrackingDto = (s, events) => ({
  trackingNumber: s.tracking_number,
  carrier: s.carrier,
  status: s.status,
  destination: { city: s.destination?.city, state: s.destination?.state, pincode: s.destination?.pincode },
  createdAt: s.created_at,
  updatedAt: s.updated_at,
  events: events.map((e) => ({ status: e.status, location: e.location, occurredAt: e.occurred_at })),
});

function canSee(user, s) {
  if (user.role === 'ADMIN') return true;
  if (user.role === 'MERCHANT') return s.merchant_id === user.id;
  return s.customer_id === user.id;
}

export function createShipmentService({ knex, shipments, redis, config, logger }) {
  const event = (eventType, payload, correlationId = getCorrelationId()) =>
    buildEvent({ eventType, payload, producer: SERVICE, correlationId });

  return {
    /** order.confirmed → shipment CREATED + shipment.created (idempotent on order_id). */
    async createForOrder(trx, evt) {
      const p = evt.payload;
      if (await shipments.findByOrder(p.orderId, trx)) return { status: 'exists' };
      if (await shipments.isOrderCancelled(trx, p.orderId)) return { status: 'order_cancelled' };

      const id = randomUUID();
      const now = new Date();
      let trackingNumber = generateTrackingNumber();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const clash = await trx('shipments').where({ tracking_number: trackingNumber }).first();
        if (!clash) break;
        trackingNumber = generateTrackingNumber();
      }
      await shipments.insert(trx, {
        id,
        order_id: p.orderId,
        tracking_number: trackingNumber,
        carrier: config.carrierName,
        status: S.CREATED,
        last_event_seq: 0,
        origin_warehouse_id: p.originWarehouseId,
        destination: p.shippingAddress,
        customer_id: p.customerId,
        customer_email: p.customerEmail ?? null,
        merchant_id: p.merchantId,
      });
      await shipments.insertEvent(trx, {
        id: randomUUID(),
        shipment_id: id,
        status: S.CREATED,
        location: 'Label created',
        seq: 0,
        occurred_at: now,
      });
      await addToOutbox(
        trx,
        event(
          EVENTS.SHIPMENT_CREATED,
          {
            shipmentId: id,
            orderId: p.orderId,
            trackingNumber,
            carrier: config.carrierName,
            customerId: p.customerId,
            customerEmail: p.customerEmail ?? null,
            originWarehouseId: p.originWarehouseId,
          },
          evt.correlationId,
        ),
        { aggregateType: 'shipment', aggregateId: id },
      );
      logger.info({ orderId: p.orderId, trackingNumber }, 'Shipment created');
      return { status: 'created', trackingNumber };
    },

    /** order.cancelled → cancel the shipment if the parcel hasn't been picked up yet. */
    async cancelForOrder(trx, evt) {
      const { orderId } = evt.payload;
      await shipments.markOrderCancelled(trx, orderId);
      const s = await shipments.findByOrderForUpdate(trx, orderId);
      if (!s) return { status: 'no_shipment' };
      if (s.status !== S.CREATED) {
        logger.warn({ orderId, status: s.status }, 'Order cancelled after pickup; shipment continues');
        return { status: 'too_late' };
      }
      await shipments.update(trx, s.id, { status: S.CANCELLED });
      await shipments.insertEvent(trx, {
        id: randomUUID(),
        shipment_id: s.id,
        status: S.CANCELLED,
        location: 'Cancelled before pickup',
        seq: s.last_event_seq + 1,
        occurred_at: new Date(),
      });
      await shipments.update(trx, s.id, { last_event_seq: s.last_event_seq + 1 });
      await addToOutbox(
        trx,
        event(
          EVENTS.SHIPMENT_CANCELLED,
          { shipmentId: s.id, orderId, trackingNumber: s.tracking_number },
          evt.correlationId,
        ),
        { aggregateType: 'shipment', aggregateId: s.id },
      );
      return { status: 'cancelled', trackingNumber: s.tracking_number };
    },

    /**
     * Applies a verified carrier webhook. Dedupe by carrier event id, then order by seq.
     * @returns {Promise<{ outcome: string, reason?: string, trackingNumber: string }>}
     */
    async applyCarrierUpdate(update) {
      const result = await knex.transaction(async (trx) => {
        const s = await shipments.findByTrackingForUpdate(trx, update.trackingNumber);
        if (!s)
          throw errors.notFound(
            'SHIPMENT_NOT_FOUND',
            `No shipment with tracking number ${update.trackingNumber}`,
          );
        const isNew = await shipments.recordWebhook(trx, update.eventId, update);
        if (!isNew) return { outcome: 'duplicate' };

        const decision = resolveCarrierUpdate({ currentStatus: s.status, lastSeq: s.last_event_seq }, update);
        if (decision.action === 'ignore') {
          await shipments.setWebhookOutcome(trx, update.eventId, `ignored:${decision.reason}`);
          return { outcome: 'ignored', reason: decision.reason };
        }

        await shipments.update(trx, s.id, { status: update.status, last_event_seq: update.seq });
        await shipments.insertEvent(trx, {
          id: randomUUID(),
          shipment_id: s.id,
          status: update.status,
          location: update.location ?? null,
          seq: update.seq,
          occurred_at: update.occurredAt,
        });
        await shipments.setWebhookOutcome(trx, update.eventId, 'applied');
        await addToOutbox(
          trx,
          event(EVENTS.SHIPMENT_STATUS_CHANGED, {
            shipmentId: s.id,
            orderId: s.order_id,
            trackingNumber: s.tracking_number,
            customerId: s.customer_id,
            customerEmail: s.customer_email,
            fromStatus: s.status,
            toStatus: update.status,
            seq: update.seq,
            location: update.location ?? null,
            occurredAt: update.occurredAt,
          }),
          { aggregateType: 'shipment', aggregateId: s.id },
        );
        return { outcome: 'applied', reason: decision.reason, from: s.status, to: update.status };
      });
      // Immediate invalidation; the shipment.status_changed consumer invalidates again (event-driven).
      if (result.outcome === 'applied') await invalidate(redis, trackingKey(update.trackingNumber));
      logger.info({ trackingNumber: update.trackingNumber, ...result }, 'Carrier webhook processed');
      return { ...result, trackingNumber: update.trackingNumber };
    },

    async track(trackingNumber) {
      const { value, cache } = await cacheAside({
        redis,
        key: trackingKey(trackingNumber),
        ttlSeconds: config.trackingCacheTtlSeconds,
        enabled: config.trackingCacheEnabled,
        service: SERVICE,
        cache: 'tracking',
        loader: async () => {
          const s = await shipments.findByTracking(trackingNumber);
          if (!s) return null;
          return toTrackingDto(s, await shipments.events(s.id));
        },
      });
      if (!value) throw errors.notFound('TRACKING_NOT_FOUND', 'No shipment found for this tracking number');
      return { value, cache };
    },

    invalidateTracking: (tn) => invalidate(redis, trackingKey(tn)),

    async get(user, id) {
      const s = await shipments.findById(id);
      if (!s || !canSee(user, s)) throw errors.notFound('SHIPMENT_NOT_FOUND', 'Shipment not found');
      return toShipmentDto(s, await shipments.events(s.id));
    },

    async list(user, { orderId }) {
      const filter = { orderId };
      if (user.role === 'CUSTOMER') filter.customerId = user.id;
      if (user.role === 'MERCHANT') filter.merchantId = user.id;
      const rows = await shipments.list(filter);
      return { data: rows.map((s) => toShipmentDto(s)) };
    },
  };
}
