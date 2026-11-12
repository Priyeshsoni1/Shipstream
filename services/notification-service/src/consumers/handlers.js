import { idempotentHandlers } from '@shipstream/messaging';
import { EVENT_TEMPLATES } from '../services/notificationService.js';

export function createNotificationHandlers({ knex, notificationService, logger }) {
  const handlers = Object.fromEntries(
    Object.keys(EVENT_TEMPLATES).map((type) => [
      type,
      (e, trx) => notificationService.recordFromEvent(trx, e),
    ]),
  );
  return idempotentHandlers(knex, handlers, logger);
}
