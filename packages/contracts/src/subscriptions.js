import { EVENTS as E } from './events.js';

/**
 * Topology as code: which service consumes which events.
 *
 * Publishers assert every subscriber's main queue + bindings before their first publish, so an
 * event is never dropped just because the consuming service hasn't started yet (RabbitMQ discards
 * messages routed to a topic exchange with no bound queue). Each consumer still owns its retry
 * queues and DLQ.
 */
export const SUBSCRIPTIONS = Object.freeze({
  'inventory-service': [E.ORDER_CREATED, E.ORDER_CANCELLED, E.ORDER_DELIVERED, E.ORDER_RETURNED],
  'order-service': [
    E.INVENTORY_RESERVED,
    E.INVENTORY_REJECTED,
    E.INVENTORY_SKU_UPSERTED,
    E.SHIPMENT_STATUS_CHANGED,
  ],
  'shipment-service': [E.ORDER_CONFIRMED, E.ORDER_CANCELLED, E.SHIPMENT_STATUS_CHANGED],
  'notification-service': [
    E.ORDER_CONFIRMED,
    E.ORDER_CANCELLED,
    E.SHIPMENT_CREATED,
    E.SHIPMENT_STATUS_CHANGED,
  ],
  'carrier-simulator': [E.SHIPMENT_CREATED, E.SHIPMENT_CANCELLED],
});
