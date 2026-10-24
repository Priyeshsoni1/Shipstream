import { Router } from 'express';
import { validate } from '@shipstream/common';
import { authenticate, requireRole } from '@shipstream/auth-middleware';
import { byUserOrIp, rateLimit } from '@shipstream/cache';
import * as s from '../validators/inventorySchemas.js';

export function createInventoryRoutes({ controller, config, redis, adminRouter }) {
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
  const manage = [auth, requireRole('ADMIN', 'MERCHANT'), limiter];

  router.use(adminRouter([auth, requireRole('ADMIN')]));

  // Catalog is public (read-only), cached in Redis.
  router.get('/products', limiter, validate({ query: s.listProductsQuery }), controller.listProducts);
  router.get('/products/:id', validate({ params: s.idParams }), controller.getProduct);
  router.post('/products', ...manage, validate({ body: s.createProductSchema }), controller.createProduct);
  router.patch(
    '/products/:id',
    ...manage,
    validate({ params: s.idParams, body: s.updateProductSchema }),
    controller.updateProduct,
  );

  router.post('/skus', ...manage, validate({ body: s.createSkuSchema }), controller.createSku);

  router.get('/warehouses', auth, controller.listWarehouses);
  router.post(
    '/warehouses',
    auth,
    requireRole('ADMIN'),
    validate({ body: s.createWarehouseSchema }),
    controller.createWarehouse,
  );

  router.put(
    '/stock/:skuId/:warehouseId',
    ...manage,
    validate({ params: s.stockParamsSchema, body: s.setStockSchema }),
    controller.setStock,
  );
  router.get('/stock', auth, validate({ query: s.stockQuery }), controller.getStock);

  router.get(
    '/reservations/:orderId',
    auth,
    requireRole('ADMIN', 'MERCHANT'),
    validate({ params: s.orderIdParams }),
    controller.getReservation,
  );
  return router;
}
