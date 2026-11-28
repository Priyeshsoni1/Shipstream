# ADR-0001: Choreography over orchestration for the order saga

**Status:** accepted

## Context

An order touches inventory, shipping and notifications. We need a distributed transaction without 2PC. The two common shapes are an **orchestrator** (a central component tells each service what to do) or **choreography** (each service reacts to events and emits its own).

## Decision

Use choreography. Each service subscribes to the events it cares about and publishes facts about its own state changes.

## Consequences

- ✅ No central coordinator to scale or keep available; adding a consumer (e.g. notifications) needs no change to producers.
- ✅ Each service's state machine stays inside that service.
- ⚠️ The end-to-end flow is not visible in one place. We mitigate this with the event catalog ([events.md](../events.md)), correlation ids carried in every envelope, the saga sequence diagram, and a whole-system saga test.
- ⚠️ Compensation is distributed: for example, order-service re-emits a compensating `order.cancelled` if a reservation arrives for an already-cancelled order.
- If the flow grows past about 6–8 steps with branching business rules, an orchestrator (or a workflow engine such as Temporal) would be reconsidered.
