# ADR-0005: Serverless deployment with an on-demand pump

**Status:** accepted

## Context

The live demo had to be free and fast. Render's free tier sleeps and takes 30–60s to wake. Vercel is fast and free, but serverless functions have no long-running processes, so there are no push consumers, polling relays or timers.

## Decision

Ship two runtime modes from the same code:

1. **Containers** (Docker Compose / VM): one process per service with long-running consumers and relays.
2. **Serverless** (Vercel): one function mounts every service's Express app under its usual `/api/<service>` prefix. A **pump** runs the same building blocks on demand: relay outbox batches, `basic.get` from each service's queue through the same retry/DLQ code, advance the courier simulator, and send due emails. It runs via `waitUntil` after every write, from `POST /api/system/pump` (called by open pages), and from a scheduled GitHub Action.

Each service keeps its own Postgres schema, outbox, queues and DLQ in both modes.

## Consequences

- ✅ Fast and free live demo; the identical domain code is tested in both modes (whole-system saga test runs in serverless mode).
- ⚠️ Retry delays and courier steps only progress while something triggers the pump.
- ⚠️ Cold starts open 6 AMQP connections (CloudAMQP free allows 20), so this mode suits demos, not production traffic. The container mode is the production shape.
