# Architecture

## Services

| Service                  | Owns                                                                  | Publishes                                                                                  | Consumes                                                                                        |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| **auth-service**         | users, refresh tokens                                                 | —                                                                                          | —                                                                                               |
| **order-service**        | orders, items, status history, idempotency keys, local SKU read model | `order.created`, `order.confirmed`, `order.cancelled`, `order.delivered`, `order.returned` | `inventory.reserved`, `inventory.rejected`, `inventory.sku_upserted`, `shipment.status_changed` |
| **inventory-service**    | products, SKUs, warehouses, stock, reservations                       | `inventory.reserved`, `inventory.rejected`, `inventory.released`, `inventory.sku_upserted` | `order.created`, `order.cancelled`, `order.delivered`, `order.returned`                         |
| **shipment-service**     | shipments, shipment events, carrier webhooks                          | `shipment.created`, `shipment.status_changed`, `shipment.cancelled`                        | `order.confirmed`, `order.cancelled`, `shipment.status_changed` (cache invalidation)            |
| **notification-service** | notifications                                                         | —                                                                                          | `order.confirmed`, `order.cancelled`, `shipment.created`, `shipment.status_changed`             |
| **carrier-simulator**    | journey state in Redis                                                | HTTP webhooks (HMAC)                                                                       | `shipment.created`, `shipment.cancelled`                                                        |

## Request path

```
client → Nginx (/api/<svc>/…, prefix stripped) → service
        routes → controllers (HTTP only) → services (rules + transactions) → repositories (Knex)
```

Shared packages:

- `@shipstream/common`: Zod config loader, Pino logger with async-context fields, error types and handler, correlation-id middleware, health, graceful shutdown, keyset pagination, Swagger UI.
- `@shipstream/auth-middleware`: HS256 JWT verification, `requireRole()`.
- `@shipstream/contracts`: event names, Zod payload schemas, envelope builder and parser, subscription map.
- `@shipstream/messaging`: connection manager with reconnect, topology, confirmed publisher, consumer with retry/DLQ, outbox relay, `handleOnce`, DLQ admin routes.
- `@shipstream/cache`: ioredis client, cache-aside, versioned namespaces, sliding-window limiter (Lua).
- `@shipstream/metrics`: prom-client registry and standard metrics.

## Why order-service has a SKU read model

Pricing an order needs SKU prices and the merchant. A synchronous call to inventory would couple their availability, so inventory publishes `inventory.sku_upserted` and order-service keeps a local `sku_catalog` table. A brand-new SKU becomes orderable once that event lands (milliseconds locally); until then `POST /orders` returns `422 ORDER_UNKNOWN_SKU`.

## Failure handling cheatsheet

| Failure                                                  | What happens                                                                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Service crashes after committing but before publishing   | Outbox row stays unpublished; the relay publishes it on restart.                                                                 |
| Broker confirms but relay crashes before marking the row | Row is republished; consumers drop the duplicate via `processed_events`.                                                         |
| Handler throws (DB down, bug)                            | Copy to `retry.5s → 30s → 2m`, then the DLQ; replay with `POST /admin/dlq/replay`.                                               |
| Payload fails the Zod contract                           | Straight to the DLQ (retrying can't fix it).                                                                                     |
| Two orders race for the last unit                        | Conditional UPDATE: one succeeds, the other is rejected → `order.cancelled`.                                                     |
| Customer cancels while the reservation is in flight      | Order-service sees `inventory.reserved` for a cancelled order and re-emits a compensating `order.cancelled`; inventory releases. |
| Order cancelled before its shipment exists               | Shipment-service stores a tombstone; a late `order.confirmed` creates nothing.                                                   |
| Courier sends the same webhook twice                     | Deduped by `carrier_event_id`.                                                                                                   |
| Courier webhooks arrive out of order                     | Lower `seq` is ignored; a forward jump on the journey is accepted.                                                               |
| Client retries `POST /orders` after a timeout            | Same Idempotency-Key returns the original order.                                                                                 |
| Redis down                                               | Rate limiter fails open; caches fall back to the database.                                                                       |
| SIGTERM                                                  | Readiness 503, then drain, stop consumers, finish in-flight, close connections.                                                  |

## Correlation

`X-Correlation-Id` (or a new UUID) is bound to an `AsyncLocalStorage` context per request. It is copied into every event envelope written during the request, and consumers restore it before running a handler, so every log line for one order carries the same id.
