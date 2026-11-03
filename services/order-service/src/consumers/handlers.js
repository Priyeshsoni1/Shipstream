import { EVENTS } from '@shipstream/contracts';
import { idempotentHandlers } from '@shipstream/messaging';

/** Order-service side of the choreographed saga. */
export function createOrderHandlers({ knex, orderService, logger }) {
  return idempotentHandlers(
    knex,
    {
      [EVENTS.INVENTORY_RESERVED]: (e, trx) => orderService.onInventoryReserved(trx, e),
      [EVENTS.INVENTORY_REJECTED]: (e, trx) => orderService.onInventoryRejected(trx, e),
      [EVENTS.SHIPMENT_STATUS_CHANGED]: (e, trx) => orderService.onShipmentStatusChanged(trx, e),
      [EVENTS.INVENTORY_SKU_UPSERTED]: (e, trx) => orderService.onSkuUpserted(trx, e),
    },
    logger,
  );
}
