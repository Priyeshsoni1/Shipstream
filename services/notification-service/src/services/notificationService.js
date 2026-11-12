import { randomUUID } from 'node:crypto';
import { errors, toPage } from '@shipstream/common';
import { EVENTS } from '@shipstream/contracts';
import { render } from '../templates/index.js';

/** Which template each consumed event maps to. */
export const EVENT_TEMPLATES = {
  [EVENTS.ORDER_CONFIRMED]: 'ORDER_CONFIRMED',
  [EVENTS.ORDER_CANCELLED]: 'ORDER_CANCELLED',
  [EVENTS.SHIPMENT_CREATED]: 'SHIPMENT_CREATED',
  [EVENTS.SHIPMENT_STATUS_CHANGED]: 'SHIPMENT_UPDATE',
};

export const backoffSeconds = (attempts) => Math.min(3600, 5 * 2 ** attempts);

const toDto = (n) => ({
  id: n.id,
  userId: n.user_id,
  recipient: n.recipient,
  channel: n.channel,
  template: n.template,
  subject: n.subject,
  payload: n.payload,
  status: n.status,
  attempts: n.attempts,
  lastError: n.last_error,
  sentAt: n.sent_at,
  previewUrl: n.preview_url,
  createdAt: n.created_at,
});

export function createNotificationService({ knex, notifications, mailer, config, logger }) {
  return {
    /**
     * Records a notification inside the consumer transaction. Sending happens later in the
     * sender loop, so a slow or failing SMTP server never blocks or poisons the event queue.
     */
    async recordFromEvent(trx, evt) {
      const template = EVENT_TEMPLATES[evt.eventType];
      const p = evt.payload;
      if (evt.eventType === EVENTS.ORDER_CANCELLED && p.compensating) return { status: 'skipped' };
      const { subject } = render(template, p, { appUrl: config.publicAppUrl });
      await notifications.insert(trx, {
        id: randomUUID(),
        user_id: p.customerId,
        recipient: p.customerEmail ?? null,
        channel: 'EMAIL',
        template,
        subject,
        payload: p,
        source_event_id: evt.eventId,
        status: p.customerEmail ? 'PENDING' : 'FAILED',
        last_error: p.customerEmail ? null : 'No recipient email on event',
      });
      return { status: 'recorded' };
    },

    /** Sends due notifications with exponential backoff; gives up after MAX_SEND_ATTEMPTS. */
    async sendDue(limit = 20) {
      return knex.transaction(async (trx) => {
        const due = await notifications.claimDue(trx, limit);
        let sent = 0;
        let failed = 0;
        await Promise.all(
          due.map(async (n) => {
            try {
              const content = render(n.template, n.payload, { appUrl: config.publicAppUrl });
              const { previewUrl } = await mailer.send({ to: n.recipient, ...content });
              await notifications.markSent(trx, n.id, { previewUrl });
              sent += 1;
            } catch (err) {
              const attempts = n.attempts + 1;
              const final = attempts >= config.maxSendAttempts;
              await notifications.markFailedAttempt(trx, n.id, {
                attempts,
                error: err.message,
                final,
                retryInSeconds: backoffSeconds(attempts),
              });
              failed += 1;
              logger.warn(
                { notificationId: n.id, attempts, final, err: { message: err.message } },
                'Email send failed',
              );
            }
          }),
        );
        return { sent, failed };
      });
    },

    async list(user, { cursor, limit, scope }) {
      const userId = user.role === 'ADMIN' && scope === 'all' ? undefined : user.id;
      const rows = await notifications.list({ userId, cursor, limit });
      const page = toPage(rows, limit);
      return { data: page.data.map(toDto), nextCursor: page.nextCursor };
    },

    async get(user, id) {
      const n = await notifications.findById(id);
      if (!n || (user.role !== 'ADMIN' && n.user_id !== user.id)) {
        throw errors.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
      }
      return { ...toDto(n), html: render(n.template, n.payload, { appUrl: config.publicAppUrl }).html };
    },
  };
}
