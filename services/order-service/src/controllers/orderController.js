import { errors } from '@shipstream/common';
import { idempotencyKeySchema } from '../validators/orderSchemas.js';

export function createOrderController(orderService) {
  return {
    async create(req, res) {
      const key = req.get('idempotency-key');
      if (!key)
        throw errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header (UUID) is required');
      if (!idempotencyKeySchema.safeParse(key).success) {
        throw errors.badRequest('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key must be a UUID');
      }
      const result = await orderService.placeOrder(req.user, req.body, key.toLowerCase());
      if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
      if (result.code === 201) res.setHeader('Location', `/api/orders/${result.body.id}`);
      res.status(result.code).json(result.body);
    },
    list: async (req, res) => res.json(await orderService.list(req.user, req.validatedQuery)),
    stats: async (req, res) => res.json(await orderService.stats(req.user)),
    get: async (req, res) => res.json(await orderService.get(req.user, req.params.id)),
    cancel: async (req, res) => res.json(await orderService.cancel(req.user, req.params.id, req.body.reason)),
  };
}
