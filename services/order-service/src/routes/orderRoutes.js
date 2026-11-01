import { Router } from 'express';
import { validate } from '@shipstream/common';
import { authenticate, requireRole } from '@shipstream/auth-middleware';
import { byUserOrIp, rateLimit } from '@shipstream/cache';
import {
  cancelOrderSchema,
  createOrderSchema,
  idParams,
  listOrdersQuery,
} from '../validators/orderSchemas.js';

/** Mounted at /api/orders by Nginx / the gateway, so paths here are relative to that. */
export function createOrderRoutes({ controller, config, redis, adminRouter }) {
  const router = Router();
  const auth = authenticate({ secret: config.jwtSecret });
  const limiter = rateLimit({
    redis,
    name: 'api',
    service: config.service,
    windowMs: 60_000,
    max: config.apiRateLimitPerMin,
    keyGenerator: byUserOrIp,
    enabled: config.rateLimitEnabled,
  });

  router.use(adminRouter([auth, requireRole('ADMIN')]));
  router.post('/', auth, limiter, validate({ body: createOrderSchema }), controller.create);
  router.get('/', auth, limiter, validate({ query: listOrdersQuery }), controller.list);
  router.get('/stats', auth, limiter, controller.stats);
  router.get('/:id', auth, limiter, validate({ params: idParams }), controller.get);
  router.post(
    '/:id/cancel',
    auth,
    limiter,
    validate({ params: idParams, body: cancelOrderSchema }),
    controller.cancel,
  );
  return router;
}
