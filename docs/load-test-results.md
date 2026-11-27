# Load test results

> Every number here must come from a real k6 run. Leave a row blank rather than estimating.

## Setup

|            |                                                             |
| ---------- | ----------------------------------------------------------- |
| Machine    | _CPU model, cores, RAM, OS_                                 |
| Stack      | `docker compose up` (all services, 1 replica each), Node 22 |
| k6 version | _e.g. v0.55_                                                |
| Date       | _YYYY-MM-DD_                                                |
| Git commit | _sha_                                                       |

Commands:

```bash
# throughput runs measure the system, not the limiter
RATE_LIMIT_ENABLED=false docker compose up -d
npm run seed:demo
k6 run -e VUS=50 load-tests/create-orders.js

# tracking: once with the cache off, once on
TRACKING_CACHE_ENABLED=false RATE_LIMIT_ENABLED=false docker compose up -d shipment-service
k6 run -e VUS=100 load-tests/track-shipments.js
TRACKING_CACHE_ENABLED=true RATE_LIMIT_ENABLED=false docker compose up -d shipment-service
k6 run -e VUS=100 load-tests/track-shipments.js

# spike: limiter ON
RATE_LIMIT_ENABLED=true docker compose up -d
k6 run load-tests/spike.js
```

Export a run with `k6 run --summary-export=load-tests/results/<name>.json …` and copy the numbers below.

## Results

### Order creation (`create-orders.js`)

| VUs | Requests | RPS | p50 | p95 | p99 | Error rate | Threshold p95 < 300ms |
| --- | -------- | --- | --- | --- | --- | ---------- | --------------------- |
|     |          |     |     |     |     |            |                       |

Saga throughput during the run (Grafana, "Order saga transitions / min"): _…_
Max outbox lag p95: _…_

### Public tracking: cache impact (`track-shipments.js`)

| Mode       | VUs | RPS | p50 | p95 | p99 | Error rate | Hit ratio |
| ---------- | --- | --- | --- | --- | --- | ---------- | --------- |
| Cache off  |     |     |     |     |     |            | —         |
| Cache on   |     |     |     |     |     |            |           |
| **Change** |     |     |     |     |     |            |           |

### Spike (`spike.js`)

| Peak arrival rate | 201s | 429s | Other errors | Queue depth peak | Time to drain |
| ----------------- | ---- | ---- | ------------ | ---------------- | ------------- |
|                   |      |      |              |                  |               |

Screenshot: `docs/img/grafana-spike.png`
