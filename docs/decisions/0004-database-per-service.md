# ADR-0004: Database per service

**Status:** accepted

## Context

Shared databases let services couple through tables, break each other with migrations, and turn the database into a hidden synchronous dependency.

## Decision

Each service owns its own database (`auth_db`, `orders_db`, `inventory_db`, `shipments_db`, `notifications_db`) on the same Postgres server locally. No service queries another's tables; data needed elsewhere travels through events (e.g. order-service's `sku_catalog` read model fed by `inventory.sku_upserted`). In the single-database Vercel deployment the same isolation is kept with **one schema per service** (Knex `searchPath`).

## Consequences

- ✅ Independent migrations, deploys and scaling; clear ownership.
- ✅ Each service can pick indexes and constraints for its own access patterns (e.g. `CHECK (available >= 0)` on stock).
- ⚠️ No cross-service joins or transactions: consistency is eventual and handled by the saga.
- ⚠️ Read models (SKU catalog) can lag their source by the event delay; the API returns `422 ORDER_UNKNOWN_SKU` for a SKU it has not seen yet.
