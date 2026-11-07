import { Router } from 'express';
import { validate } from '@shipstream/common';
import { authenticate, requireRole } from '@shipstream/auth-middleware';
import { byIp, byUserOrIp, rateLimit } from '@shipstream/cache';
import { idParams, listQuery, trackingParams } from '../validators/shipmentSchemas.js';

export function createShipmentRoutes({ controller, config, redis, adminRouter }) {
  const router = Router();
  const auth = authenticate({ secret: config.jwtSecret });
  const trackingLimiter = rateLimit({
    redis,
    name: 'tracking',
    service: config.service,
    windowMs: 60_000,
    max: config.trackingRateLimitPerMin,
    keyGenerator: byIp,
    enabled: config.rateLimitEnabled,
  });
  const apiLimiter = rateLimit({
    redis,
    name: 'api',
    service: config.service,
    windowMs: 60_000,
    max: config.apiRateLimitPerMin,
    keyGenerator: byUserOrIp,
    enabled: config.rateLimitEnabled,
  });

  router.use(adminRouter([auth, requireRole('ADMIN')]));
  router.get(
    '/track/:trackingNumber',
    trackingLimiter,
    validate({ params: trackingParams }),
    controller.track,
  );
  router.post('/webhooks/carrier', controller.carrierWebhook);
  router.get('/', auth, apiLimiter, validate({ query: listQuery }), controller.list);
  router.get('/:id', auth, apiLimiter, validate({ params: idParams }), controller.get);
  return router;
}
