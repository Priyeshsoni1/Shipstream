import { errors } from '@shipstream/common';
import { isFresh, verifySignature } from '../domain/webhookSignature.js';
import { carrierWebhookSchema } from '../validators/shipmentSchemas.js';

export function createShipmentController({ shipmentService, config }) {
  return {
    async track(req, res) {
      const { value, cache } = await shipmentService.track(req.params.trackingNumber);
      res.setHeader('X-Cache', cache.toUpperCase());
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.json(value);
    },

    /** HMAC over the raw bytes first; only then parse and trust the body. */
    async carrierWebhook(req, res) {
      const raw = req.rawBody ?? Buffer.from('');
      if (!verifySignature(raw, req.get('x-signature'), config.webhookSecret)) {
        throw errors.unauthorized('WEBHOOK_INVALID_SIGNATURE', 'Webhook signature verification failed');
      }
      const update = carrierWebhookSchema.parse(req.body);
      if (!isFresh(update.sentAt, config.webhookMaxAgeSeconds)) {
        throw errors.unauthorized(
          'WEBHOOK_EXPIRED',
          `Webhook timestamp outside the ${config.webhookMaxAgeSeconds}s window`,
        );
      }
      res.json(await shipmentService.applyCarrierUpdate(update));
    },

    get: async (req, res) => res.json(await shipmentService.get(req.user, req.params.id)),
    list: async (req, res) => res.json(await shipmentService.list(req.user, req.validatedQuery)),
  };
}
