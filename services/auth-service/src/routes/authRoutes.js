import { Router } from 'express';
import { validate } from '@shipstream/common';
import { authenticate } from '@shipstream/auth-middleware';
import { byIp, rateLimit } from '@shipstream/cache';
import { loginSchema, refreshSchema, registerSchema } from '../validators/authSchemas.js';

export function createAuthRoutes({ controller, config, redis }) {
  const router = Router();
  const credentialLimiter = rateLimit({
    redis,
    name: 'login',
    service: config.service,
    windowMs: 60_000,
    max: config.loginRateLimitPerMin,
    keyGenerator: byIp,
    enabled: config.rateLimitEnabled,
  });

  router.post('/register', credentialLimiter, validate({ body: registerSchema }), controller.register);
  router.post('/login', credentialLimiter, validate({ body: loginSchema }), controller.login);
  router.post('/refresh', validate({ body: refreshSchema }), controller.refresh);
  router.post('/logout', validate({ body: refreshSchema }), controller.logout);
  router.get('/me', authenticate({ secret: config.jwtSecret }), controller.me);
  return router;
}
