# ADR-0003: RabbitMQ over Kafka at this scale

**Status:** accepted

## Context

We need durable pub/sub with per-consumer queues, retries with delay, dead-lettering and a zero-cost hosted option.

## Decision

RabbitMQ 3.13 with one durable topic exchange, a queue per consuming service, TTL-based retry queues and a DLQ per service.

## Consequences

- ✅ Retry with delay and dead-lettering come from built-in queue features (`x-message-ttl`, `x-dead-letter-*`); in Kafka these need extra retry topics and consumer logic.
- ✅ Per-message acks and `prefetch` give simple back-pressure; management UI out of the box; free hosted tier (CloudAMQP) and tiny local footprint.
- ⚠️ No log replay: a new consumer can't re-read history. For this domain the outbox table (7-day retention) and the DLQ replay endpoint cover operational replay needs.
- ⚠️ Ordering is per queue, not per key. The design tolerates reordering (state machines, sequence numbers, idempotency) rather than relying on it.
- Kafka becomes attractive above tens of thousands of events per second, or when event sourcing or stream processing is needed.
