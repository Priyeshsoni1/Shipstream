# Event catalog

All events go to the durable topic exchange **`shipstream.events`** with routing key = `eventType`. Schemas live in [`packages/contracts/src/schemas.js`](../packages/contracts/src/schemas.js) and are validated by both the producer (before writing to the outbox) and the consumer (on receipt; failures go straight to the DLQ).

## Envelope

```json
{
  "eventId": "3f0c…", // UUID, also the AMQP messageId; consumers dedupe on it
  "eventType": "order.created",
  "eventVersion": 1,
  "occurredAt": "2026-11-29T10:15:00.000Z",
  "correlationId": "c7a1…", // from the originating HTTP request
  "producer": "order-service",
  "payload": {}
}
```

## Events

| Event                     | Producer  | Consumers                             | Payload                                                                                                                           |
| ------------------------- | --------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `order.created`           | order     | inventory                             | `orderId, customerId, customerEmail, merchantId, items[{skuId, quantity, unitPrice}], totalAmount, currency, shippingAddress`     |
| `order.confirmed`         | order     | shipment, notification                | `orderId, customerId, customerEmail, merchantId, reservationId, originWarehouseId, items, totalAmount, currency, shippingAddress` |
| `order.cancelled`         | order     | inventory, shipment, notification     | `orderId, customerId, customerEmail, previousStatus, reason, compensating?`                                                       |
| `order.delivered`         | order     | inventory (commit reservation)        | `orderId, customerId, deliveredAt`                                                                                                |
| `order.returned`          | order     | inventory (restock)                   | `orderId, customerId, reason`                                                                                                     |
| `inventory.reserved`      | inventory | order                                 | `orderId, reservationId, lines[{skuId, warehouseId, quantity}]`                                                                   |
| `inventory.rejected`      | inventory | order                                 | `orderId, reason, insufficient[{skuId, requested, available}]`                                                                    |
| `inventory.released`      | inventory | — (audit)                             | `orderId, reservationId, reason`                                                                                                  |
| `inventory.sku_upserted`  | inventory | order (read model)                    | `skuId, productId, merchantId, code, productName, price, currency`                                                                |
| `shipment.created`        | shipment  | carrier-simulator, notification       | `shipmentId, orderId, trackingNumber, carrier, customerId, customerEmail, originWarehouseId`                                      |
| `shipment.status_changed` | shipment  | order, notification, shipment (cache) | `shipmentId, orderId, trackingNumber, customerId, customerEmail, fromStatus, toStatus, seq, location, occurredAt`                 |
| `shipment.cancelled`      | shipment  | carrier-simulator                     | `shipmentId, orderId, trackingNumber`                                                                                             |

`inventory.sku_upserted` is an addition to the original catalog: it feeds order-service's local SKU read model (see [architecture](architecture.md#why-order-service-has-a-sku-read-model)).

## Queues per consuming service

```
<service>.events        main queue, bound to the routing keys above
<service>.retry.5s      TTL 5s  → dead-letters back to <service>.events
<service>.retry.30s     TTL 30s → dead-letters back to <service>.events
<service>.retry.2m      TTL 2m  → dead-letters back to <service>.events
<service>.dlq           parked messages (x-dlq-reason, x-retry-count, x-failed-at)
```

Headers: `x-retry-count`, `x-last-error`, `x-dlq-reason`, `x-original-routing-key`, `x-correlation-id`.

## Versioning

Breaking changes bump `eventVersion`. Consumers must keep accepting the previous version until every producer has moved on. Additive optional fields do not need a bump; Zod drops unknown keys, so older consumers keep working.
