import { EVENTS } from '@shipstream/contracts';
import { handleOnce } from '@shipstream/messaging';

export function createShipmentHandlers({ knex, shipmentService, logger }) {
  return {
    [EVENTS.ORDER_CONFIRMED]: async (e) => {
      const { duplicate } = await handleOnce(knex, e, (trx) => shipmentService.createForOrder(trx, e));
      if (duplicate) logger.info('Duplicate order.confirmed skipped');
    },
    [EVENTS.ORDER_CANCELLED]: async (e) => {
      const { duplicate, result } = await handleOnce(knex, e, (trx) =>
        shipmentService.cancelForOrder(trx, e),
      );
      if (!duplicate && result?.trackingNumber)
        await shipmentService.invalidateTracking(result.trackingNumber);
    },
    // Event-driven cache invalidation: any instance (or a future read replica service) drops the
    // cached tracking view when the status changes. Deleting a key is naturally idempotent.
    [EVENTS.SHIPMENT_STATUS_CHANGED]: async (e) => {
      await shipmentService.invalidateTracking(e.payload.trackingNumber);
    },
  };
}
