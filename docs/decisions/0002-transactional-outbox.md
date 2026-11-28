# ADR-0002: Transactional outbox instead of dual writes

**Status:** accepted

## Context

After committing a state change a service must publish an event. Writing to Postgres and then publishing to RabbitMQ (a "dual write") can fail between the two steps: we either lose the event (commit, then crash) or publish an event for a change that rolled back (publish, then fail).

## Decision

Write the event into an `outbox` table **in the same transaction** as the business change. A relay polls `outbox WHERE published_at IS NULL ORDER BY created_at LIMIT n FOR UPDATE SKIP LOCKED`, publishes with **publisher confirms**, then sets `published_at`. Published rows are purged after 7 days.

## Consequences

- ✅ Atomicity: the event exists if and only if the change committed.
- ✅ `SKIP LOCKED` lets several relay instances run safely (tested with two concurrent relays publishing exactly once).
- ⚠️ Delivery is at-least-once: a crash between broker confirm and marking the row republishes it. All consumers are therefore idempotent (`processed_events`).
- ⚠️ Adds polling latency (≈ the relay interval, 500ms by default) and one table per publishing service. CDC (Debezium) would remove polling but adds Kafka Connect, which is not worth it at this scale.
