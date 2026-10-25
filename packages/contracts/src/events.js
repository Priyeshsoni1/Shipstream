/** Topic exchange every service publishes to. Routing key = eventType. */
export const EXCHANGE = 'shipstream.events';

export const EVENTS = Object.freeze({
  ORDER_CREATED: 'order.created',
  ORDER_CONFIRMED: 'order.confirmed',
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_DELIVERED: 'order.delivered',
  ORDER_RETURNED: 'order.returned',
  INVENTORY_RESERVED: 'inventory.reserved',
  INVENTORY_REJECTED: 'inventory.rejected',
  INVENTORY_RELEASED: 'inventory.released',
  INVENTORY_SKU_UPSERTED: 'inventory.sku_upserted',
  SHIPMENT_CREATED: 'shipment.created',
  SHIPMENT_STATUS_CHANGED: 'shipment.status_changed',
  SHIPMENT_CANCELLED: 'shipment.cancelled',
});

export const ORDER_STATUS = Object.freeze({
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  SHIPPED: 'SHIPPED',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  RETURNED: 'RETURNED',
});

export const SHIPMENT_STATUS = Object.freeze({
  CREATED: 'CREATED',
  PICKED_UP: 'PICKED_UP',
  IN_TRANSIT: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  FAILED_ATTEMPT: 'FAILED_ATTEMPT',
  DELIVERED: 'DELIVERED',
  RTO: 'RTO',
  CANCELLED: 'CANCELLED',
});
