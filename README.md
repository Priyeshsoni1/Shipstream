# ShipStream

**Event-driven logistics microservices in Node.js.** Customers place orders, inventory reserves stock without ever overselling, shipments are created and tracked through signed courier webhooks, and customers get emails at every step. Five services coordinate only through RabbitMQ events (a choreographed saga), with a transactional outbox, idempotent consumers, retry tiers with dead-letter queues, Redis caching and rate limiting, and Prometheus/Grafana metrics.

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![RabbitMQ](https://img.shields.io/badge/RabbitMQ-3.13-FF6600?logo=rabbitmq&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Prometheus](https://img.shields.io/badge/Prometheus-Grafana-E6522C?logo=prometheus&logoColor=white)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-000?logo=vercel)
![CI](https://github.com/Priyeshsoni1/shipstream/actions/workflows/ci.yml/badge.svg)

|                     |                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Live demo**       | [shipstream-six.vercel.app](https://shipstream-six.vercel.app) (use a demo account below)                                                                                                                                                                                                                                                 |
| **Public tracking** | [shipstream-six.vercel.app/track](https://shipstream-six.vercel.app/track)                                                                                                                                                                                                                                                                |
| **API docs**        | [orders](https://shipstream-six.vercel.app/api/orders/docs) · [inventory](https://shipstream-six.vercel.app/api/inventory/docs) · [shipments](https://shipstream-six.vercel.app/api/shipments/docs) · [auth](https://shipstream-six.vercel.app/api/auth/docs) · [notifications](https://shipstream-six.vercel.app/api/notifications/docs) |

**Demo accounts**

| Role     | Email                     | Password         |
| -------- | ------------------------- | ---------------- |
| Customer | `customer@shipstream.dev` | `Customer@12345` |
| Merchant | `merchant@shipstream.dev` | `Merchant@12345` |
| Admin    | `admin@shipstream.dev`    | `Admin@12345`    |

---

## Architecture

```mermaid
flowchart LR
  C[Browser / k6 / curl] --> N[Nginx edge<br/>routing · limit_req · gzip]
  N --> A[auth-service]
  N --> O[order-service]
  N --> I[inventory-service]
  N --> S[shipment-service]
  N --> NT[notification-service]

  A --- PA[(auth_db)]
  O --- PO[(orders_db)]
  I --- PI[(inventory_db)]
  S --- PS[(shipments_db)]
  NT --- PN[(notifications_db)]

  O <-->|outbox / consume| MQ{{RabbitMQ<br/>topic exchange<br/>shipstream.events}}
  I <-->|outbox / consume| MQ
  S <-->|outbox / consume| MQ
  NT <-->|consume| MQ
  SIM[carrier-simulator] <-->|consume| MQ
  SIM -->|HMAC webhooks| S

  S --- R[(Redis<br/>tracking cache · rate limits)]
  I --- R
  P[Prometheus] -.scrape /metrics.-> O & I & S & NT & A & SIM
  P -.-> G[Grafana]
```

- **Database per service.** No service reads another's tables. On Vercel the same code uses one database with a schema per service.
- **No synchronous service-to-service calls** in the order flow. The only HTTP between components is the carrier simulator posting webhooks, which mimics an external courier.
- Every service exposes `/health/live`, `/health/ready` (checks Postgres, RabbitMQ and Redis), `/metrics` and `/docs`.

More detail: [docs/architecture.md](docs/architecture.md) · event catalog: [docs/events.md](docs/events.md)

## The order saga

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant O as order-service
  participant I as inventory-service
  participant S as shipment-service
  participant C as carrier (simulator)
  participant N as notification-service

  U->>O: POST /orders (Idempotency-Key)
  O->>O: tx: order PENDING + outbox(order.created)
  O-->>I: order.created
  I->>I: tx: conditional UPDATE stock per line
  alt enough stock
    I-->>O: inventory.reserved
    O->>O: PENDING → CONFIRMED + outbox(order.confirmed)
    O-->>S: order.confirmed
    O-->>N: order.confirmed (email)
    S->>S: shipment CREATED + tracking number
    S-->>C: shipment.created
    loop courier journey
      C->>S: POST /webhooks/carrier (HMAC, seq)
      S-->>O: shipment.status_changed
      S-->>N: shipment.status_changed (email)
    end
    O->>O: SHIPPED → DELIVERED (or RETURNED on RTO)
    O-->>I: order.delivered → commit reservation (order.returned → restock)
  else insufficient stock
    I-->>O: inventory.rejected
    O->>O: PENDING → CANCELLED + outbox(order.cancelled)
    O-->>N: order.cancelled (email)
  end
```

**Order states:** `PENDING → CONFIRMED | CANCELLED`, `CONFIRMED → SHIPPED | CANCELLED`, `SHIPPED → DELIVERED | RETURNED`. Invalid moves return `409 ORDER_INVALID_TRANSITION`.
**Shipment states:** `CREATED → PICKED_UP → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED`, `OUT_FOR_DELIVERY → FAILED_ATTEMPT → OUT_FOR_DELIVERY | RTO`, `CREATED → CANCELLED`.

## Reliability patterns

| Pattern                           | What it guarantees                                                                                                                                                                                                                                 | Code                                                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Transactional outbox**          | The state change and the event commit together, so there is no dual write. The relay claims rows with `FOR UPDATE SKIP LOCKED`, publishes with **publisher confirms**, and only then marks them published. Any number of relays can run at once.   | [`packages/messaging/src/outbox.js`](packages/messaging/src/outbox.js)                                                           |
| **Idempotent consumers**          | The `processed_events` insert, the business change and any new outbox rows share one transaction. Redelivery is a no-op.                                                                                                                           | [`packages/messaging/src/processedEvents.js`](packages/messaging/src/processedEvents.js)                                         |
| **Idempotent API**                | `POST /orders` requires `Idempotency-Key`. Same key and body return the stored response; a different body returns 422; a concurrent duplicate returns 409; keys expire after 24h. The key completes in the same transaction as the order.          | [`services/order-service/src/services/idempotencyService.js`](services/order-service/src/services/idempotencyService.js)         |
| **Retries and DLQ**               | Each service has `<svc>.retry.5s / 30s / 2m` TTL queues that dead-letter back to the main queue, then `<svc>.dlq`. Bad payloads go straight to the DLQ. Admins can peek and replay over HTTP.                                                      | [`packages/messaging/src/consumer.js`](packages/messaging/src/consumer.js), [`admin.js`](packages/messaging/src/admin.js)        |
| **No oversell under concurrency** | `UPDATE stock SET available = available - q … WHERE available >= q` per line. Multi-line orders run in one transaction with rows locked in `sku_id` order, so there are no deadlocks, and `CHECK (available >= 0)` is the database-level backstop. | [`services/inventory-service/src/services/reservationService.js`](services/inventory-service/src/services/reservationService.js) |
| **Webhook security and ordering** | HMAC-SHA256 over the raw body checked with `timingSafeEqual`; signed timestamp within 5 minutes; dedupe by carrier event id; out-of-order updates ignored by sequence number.                                                                      | [`services/shipment-service/src/domain`](services/shipment-service/src/domain)                                                   |
| **Topology as code**              | Publishers declare every subscriber's queue before publishing, so events are never dropped when a consumer starts later.                                                                                                                           | [`packages/contracts/src/subscriptions.js`](packages/contracts/src/subscriptions.js)                                             |
| **Graceful shutdown**             | Readiness flips to 503, then HTTP stops, consumers are cancelled, in-flight handlers finish, and the channel and pools close.                                                                                                                      | [`packages/common/src/shutdown.js`](packages/common/src/shutdown.js)                                                             |

Tests prove these: the [50-concurrent-orders test](services/inventory-service/tests/integration/reservation.concurrency.test.js), [exactly-once publishing with two relays, retry → DLQ → replay](packages/messaging/tests/integration/messaging.test.js), [idempotency under concurrency](services/order-service/tests/integration/orders.api.test.js), [webhook ordering](services/shipment-service/tests/integration/webhooks.test.js), and a [whole-system saga test](serverless/tests/integration/saga.test.js).

## Caching and rate limiting

- **Public tracking:** `GET /api/shipments/track/:trackingNumber` is cache-aside in Redis (`track:<tn>`, 60s TTL), invalidated on `shipment.status_changed`. Responses carry `X-Cache: HIT|MISS`, and Prometheus counts hits and misses. `TRACKING_CACHE_ENABLED=false` turns the cache off for before/after load tests.
- **Product catalog:** a versioned cache key, bumped on product, SKU or stock writes.
- **Rate limiting:** a sliding window in one atomic Redis Lua script. Limits are per user on authenticated routes and per IP on login and tracking. Responses include `X-RateLimit-*`, and a `429` comes with `Retry-After`. Nginx `limit_req` sits in front as a coarse outer limit.

## Run it

**1. Docker Compose (the full microservice stack)**

```bash
cp .env.example .env
docker compose up --build                 # app on http://localhost:8080
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d   # + Prometheus :9090, Grafana :3000
npm run test:e2e                          # register → order → reserve → ship → deliver → notifications
```

RabbitMQ management UI: http://localhost:15672 (guest/guest).

**2. Without Docker**: needs local Postgres 16, Redis 7 and RabbitMQ 3.12+.

```bash
npm install
cp .env.example .env
psql -U postgres -f scripts/create-dbs.sql   # five databases
npm run dev            # six separate Node processes, ports 3001-3006
npm run web:dev        # UI on http://localhost:5173 (set VITE_API_TARGET if not using Nginx)
# or everything in one process:
npm run dev:monolith   # http://localhost:8080
```

**3. Vercel.** See the step-by-step guide in **[docs/deployment.md](docs/deployment.md)** (Neon + Upstash + CloudAMQP, all on free tiers).

## API walkthrough with curl

```bash
BASE=http://localhost:8080
TOKEN=$(curl -s $BASE/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"customer@shipstream.dev","password":"Customer@12345"}' | jq -r .accessToken)

SKU=$(curl -s "$BASE/api/inventory/products?search=Bottle" | jq -r '.data[0].skus[0].id')

# Place an order (retrying with the same key returns the same order)
KEY=$(uuidgen)
ORDER=$(curl -s $BASE/api/orders -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: $KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"items\":[{\"skuId\":\"$SKU\",\"quantity\":2}],\"shippingAddress\":{\"name\":\"Chitra\",\"line1\":\"221 Linking Road\",\"city\":\"Mumbai\",\"state\":\"Maharashtra\",\"pincode\":\"400050\"}}" | jq -r .id)

# Watch the saga: PENDING → CONFIRMED → SHIPPED → DELIVERED
curl -s $BASE/api/orders/$ORDER -H "Authorization: Bearer $TOKEN" | jq '.status, .statusHistory'

# Tracking (public, cached)
TN=$(curl -s "$BASE/api/shipments?orderId=$ORDER" -H "Authorization: Bearer $TOKEN" | jq -r '.data[0].trackingNumber')
curl -si $BASE/api/shipments/track/$TN | grep -i x-cache

# Emails sent for this customer
curl -s $BASE/api/notifications -H "Authorization: Bearer $TOKEN" | jq '.data[] | {subject, status, previewUrl}'
```

## Observability

- **Logs:** Pino JSON with `service`, `correlationId`, `eventId` and `userId`. The `X-Correlation-Id` header travels into the event envelope and on to every consumer's logs, so one grep follows an order across all five services.
- **Metrics:** `http_request_duration_seconds`, `events_published_total`, `events_consumed_total{result}`, `outbox_pending`, `outbox_publish_lag_seconds`, `cache_requests_total{result}`, `rate_limit_rejections_total`, `stock_reservation_conflicts_total`, `rabbitmq_queue_depth`, `order_saga_transitions_total`.
- **Grafana:** a dashboard provisioned automatically ([`observability/grafana/dashboards/shipstream.json`](observability/grafana/dashboards/shipstream.json)) showing p50/p95/p99 latency, RPS, error rate, outbox lag, DLQ depth, cache hit ratio and saga throughput. Anonymous viewers can read it at `/grafana/`.

> _Screenshot: Grafana overview dashboard — add `docs/img/grafana.png` after your first load test._

## Load testing (k6)

| Scenario                      | Script                                                           | Result                  |
| ----------------------------- | ---------------------------------------------------------------- | ----------------------- |
| Sustained order creation      | [`load-tests/create-orders.js`](load-tests/create-orders.js)     | _fill in from your run_ |
| Tracking reads, cache **off** | [`load-tests/track-shipments.js`](load-tests/track-shipments.js) | _fill in_               |
| Tracking reads, cache **on**  | same script, `TRACKING_CACHE_ENABLED=true`                       | _fill in_               |
| Spike with rate limiting      | [`load-tests/spike.js`](load-tests/spike.js)                     | _fill in_               |

Methodology and the results template are in [docs/load-test-results.md](docs/load-test-results.md). The numbers are left blank on purpose: they should come from a run on your own machine.

## Testing

```bash
npm run test:unit          # fast, no infrastructure
npm run test:integration   # real Postgres/Redis/RabbitMQ via Testcontainers (needs Docker)
npm run test:coverage      # everything, with coverage (CI publishes the summary)
npm run test:e2e           # against a running stack
```

To use already-running servers instead of Testcontainers, set `TEST_PG_URL`, `TEST_REDIS_URL` and `TEST_AMQP_URL`.

## Repository layout

```
packages/      common · auth-middleware · messaging · contracts · cache · metrics
services/      auth · order · inventory · shipment · notification · carrier-simulator
serverless/    gateway that runs every service in one process (Vercel function / local monolith)
api/           Vercel function entry point
apps/web/      React dashboard and public tracking page (Vite)
nginx/         edge proxy + web build
observability/ Prometheus config, Grafana provisioning and dashboard
load-tests/    k6 scripts
docs/          architecture, events, ADRs, deployment, load-test results
```

Inside each service: `routes → controllers (HTTP only) → services (business logic, transactions) → repositories (Knex)`, plus `consumers/`, `validators/`, `db/{migrations,seeds}` and an `openapi.yaml`.

## Design decisions

- [ADR-0001: Choreography over orchestration](docs/decisions/0001-choreography-over-orchestration.md)
- [ADR-0002: Transactional outbox over dual writes](docs/decisions/0002-transactional-outbox.md)
- [ADR-0003: RabbitMQ over Kafka at this scale](docs/decisions/0003-rabbitmq-over-kafka.md)
- [ADR-0004: Database per service](docs/decisions/0004-database-per-service.md)
- [ADR-0005: Serverless deployment with an on-demand pump](docs/decisions/0005-serverless-pump-on-vercel.md)

## License

MIT © Priyesh Soni
