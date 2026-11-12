import { Router } from 'express';
import { z } from 'zod';
import { validate } from '@shipstream/common';
import { authenticate, requireRole } from '@shipstream/auth-middleware';
import { byUserOrIp, rateLimit } from '@shipstream/cache';

const listQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  scope: z.enum(['mine', 'all']).default('mine'),
});
const idParams = z.object({ id: z.string().uuid() });

export function createNotificationRoutes({ notificationService, config, redis, adminRouter }) {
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
  router.get('/', auth, limiter, validate({ query: listQuery }), async (req, res) => {
    res.json(await notificationService.list(req.user, req.validatedQuery));
  });
  router.get('/:id', auth, limiter, validate({ params: idParams }), async (req, res) => {
    res.json(await notificationService.get(req.user, req.params.id));
  });
  return router;
}
