import { randomUUID } from 'node:crypto';
import { errors } from '@shipstream/common';
import { buildEvent, EVENTS } from '@shipstream/contracts';
import { addToOutbox } from '@shipstream/messaging';
import { stockReservationConflicts } from '@shipstream/metrics';

class InsufficientStockError extends Error {
  constructor(insufficient) {
    super('insufficient stock');
    this.insufficient = insufficient;
  }
}

/** Sums quantities per SKU and sorts by sku_id → every transaction locks rows in the same order. */
export function aggregateLines(items) {
  const totals = new Map();
  for (const item of items) totals.set(item.skuId, (totals.get(item.skuId) ?? 0) + item.quantity);
  return [...totals.entries()]
    .map(([skuId, quantity]) => ({ skuId, quantity }))
    .sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0));
}

const SERVICE = 'inventory-service';

export function createReservationService({ stock, reservations, logger }) {
  const event = (eventType, payload, source) =>
    buildEvent({ eventType, payload, producer: SERVICE, correlationId: source.correlationId });

  return {
    /**
     * Reserves every line of an order atomically (all-or-nothing) and records the outcome as an
     * outbox event in the same transaction. Stock writes happen inside a savepoint so a rejection
     * rolls back partial reservations but still commits the `inventory.rejected` event.
     * @param {import('knex').Knex.Transaction} trx
     * @param {{ correlationId: string, payload: { orderId: string, items: { skuId: string, quantity: number }[] } }} source
     */
    async reserveForOrder(trx, source) {
      const { orderId, items } = source.payload;
      if (await reservations.findByOrderForUpdate(trx, orderId)) return { status: 'already_reserved' };

      const needs = aggregateLines(items);
      let lines;
      try {
        lines = await trx.transaction(async (sp) => {
          const reserved = [];
          const insufficient = [];
          for (const need of needs) {
            let done = false;
            for (const { warehouse_id: warehouseId } of await stock.candidates(
              sp,
              need.skuId,
              need.quantity,
            )) {
              if (await stock.tryReserve(sp, { ...need, warehouseId })) {
                reserved.push({ ...need, warehouseId });
                done = true;
                break;
              }
              stockReservationConflicts.inc({ service: SERVICE });
            }
            if (!done) {
              insufficient.push({
                skuId: need.skuId,
                requested: need.quantity,
                available: await stock.totalAvailable(sp, need.skuId),
              });
            }
          }
          if (insufficient.length) throw new InsufficientStockError(insufficient);
          return reserved;
        });
      } catch (err) {
        if (!(err instanceof InsufficientStockError)) throw err;
        stockReservationConflicts.inc({ service: SERVICE });
        const rejected = event(
          EVENTS.INVENTORY_REJECTED,
          { orderId, reason: 'INSUFFICIENT_STOCK', insufficient: err.insufficient },
          source,
        );
        await addToOutbox(trx, rejected, { aggregateType: 'order', aggregateId: orderId });
        logger.info({ orderId, insufficient: err.insufficient }, 'Reservation rejected');
        return { status: 'rejected', insufficient: err.insufficient };
      }

      const reservationId = randomUUID();
      await reservations.create(trx, { id: reservationId, orderId, lines });
      await addToOutbox(trx, event(EVENTS.INVENTORY_RESERVED, { orderId, reservationId, lines }, source), {
        aggregateType: 'order',
        aggregateId: orderId,
      });
      logger.info({ orderId, reservationId }, 'Stock reserved');
      return { status: 'reserved', reservationId, lines };
    },

    /** Returns reserved units to available. Idempotent: only RESERVED reservations are released. */
    async releaseForOrder(trx, source, reason) {
      const { orderId } = source.payload;
      const reservation = await reservations.findByOrderForUpdate(trx, orderId);
      if (!reservation || reservation.status !== 'RESERVED') return { status: 'noop' };
      for (const line of await reservations.linesFor(trx, reservation.id)) {
        await stock.release(trx, {
          skuId: line.sku_id,
          warehouseId: line.warehouse_id,
          quantity: line.quantity,
        });
      }
      await reservations.setStatus(trx, reservation.id, 'RELEASED', reason);
      await addToOutbox(
        trx,
        event(EVENTS.INVENTORY_RELEASED, { orderId, reservationId: reservation.id, reason }, source),
        {
          aggregateType: 'order',
          aggregateId: orderId,
        },
      );
      logger.info({ orderId, reason }, 'Reservation released');
      return { status: 'released' };
    },

    /** Goods have left the building: drop the reserved units for good. Idempotent. */
    async commitForOrder(trx, source) {
      const { orderId } = source.payload;
      const reservation = await reservations.findByOrderForUpdate(trx, orderId);
      if (!reservation || reservation.status !== 'RESERVED') return { status: 'noop' };
      for (const line of await reservations.linesFor(trx, reservation.id)) {
        await stock.commit(trx, {
          skuId: line.sku_id,
          warehouseId: line.warehouse_id,
          quantity: line.quantity,
        });
      }
      await reservations.setStatus(trx, reservation.id, 'COMMITTED');
      return { status: 'committed' };
    },

    async getForOrder(orderId) {
      const r = await reservations.findByOrder(orderId);
      if (!r) throw errors.notFound('RESERVATION_NOT_FOUND', 'No reservation for this order');
      return {
        id: r.id,
        orderId: r.order_id,
        status: r.status,
        releaseReason: r.release_reason,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        lines: r.lines.map((l) => ({ skuId: l.sku_id, warehouseId: l.warehouse_id, quantity: l.quantity })),
      };
    },
  };
}
