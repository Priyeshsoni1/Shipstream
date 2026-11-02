import { EVENTS } from '@shipstream/contracts';
import { handleOnce } from '@shipstream/messaging';
import { bumpNamespaceVersion } from '@shipstream/cache';

/**
 * Saga participant: reacts to order lifecycle events.
 * Each handler = processed_events insert + stock change + outbox rows, in one transaction.
 */
export function createInventoryHandlers({ knex, reservationService, redis, logger }) {
  const once = (fn) => async (event) => {
    const { duplicate } = await handleOnce(knex, event, (trx) => fn(trx, event));
    if (duplicate) {
      logger.info({ eventType: event.eventType }, 'Duplicate event skipped');
      return;
    }
    // Stock numbers are part of the cached catalog; invalidate after commit.
    await bumpNamespaceVersion(redis, 'catalog');
  };

  return {
    [EVENTS.ORDER_CREATED]: once((trx, e) => reservationService.reserveForOrder(trx, e)),
    [EVENTS.ORDER_CANCELLED]: once((trx, e) => reservationService.releaseForOrder(trx, e, 'ORDER_CANCELLED')),
    [EVENTS.ORDER_DELIVERED]: once((trx, e) => reservationService.commitForOrder(trx, e)),
    [EVENTS.ORDER_RETURNED]: once((trx, e) =>
      reservationService.releaseForOrder(trx, e, 'RETURNED_TO_ORIGIN'),
    ),
  };
}
