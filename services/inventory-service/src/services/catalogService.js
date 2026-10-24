import { randomUUID } from 'node:crypto';
import { errors, getCorrelationId, toPage } from '@shipstream/common';
import { buildEvent, EVENTS } from '@shipstream/contracts';
import { addToOutbox } from '@shipstream/messaging';
import { bumpNamespaceVersion, cacheAside, getNamespaceVersion } from '@shipstream/cache';

const CATALOG_NS = 'catalog';

const toSku = (s, stockRows = []) => {
  const rows = stockRows.filter((r) => r.sku_id === s.id);
  return {
    id: s.id,
    productId: s.product_id,
    code: s.code,
    attributes: s.attributes,
    stock: {
      available: rows.reduce((n, r) => n + r.available, 0),
      reserved: rows.reduce((n, r) => n + r.reserved, 0),
      warehouses: rows.map((r) => ({
        warehouseId: r.warehouse_id,
        name: r.warehouse_name,
        city: r.warehouse_city,
        available: r.available,
        reserved: r.reserved,
      })),
    },
  };
};

const toProduct = (p, skus = [], stockRows = []) => ({
  id: p.id,
  merchantId: p.merchant_id,
  name: p.name,
  description: p.description,
  price: p.price,
  currency: p.currency,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
  skus: skus.filter((s) => s.product_id === p.id).map((s) => toSku(s, stockRows)),
});

function assertCanManage(user, merchantId) {
  if (user.role === 'ADMIN') return;
  if (user.role === 'MERCHANT' && user.id === merchantId) return;
  throw errors.forbidden('INVENTORY_FORBIDDEN', 'You can only manage your own products');
}

/** Builds the event that keeps order-service's local SKU catalog (read model) in sync. */
function skuUpsertedEvent(product, sku) {
  return buildEvent({
    eventType: EVENTS.INVENTORY_SKU_UPSERTED,
    producer: 'inventory-service',
    correlationId: getCorrelationId(),
    payload: {
      skuId: sku.id,
      productId: product.id,
      merchantId: product.merchant_id,
      code: sku.code,
      productName: product.name,
      price: product.price,
      currency: product.currency,
    },
  });
}

export function createCatalogService({ knex, catalog, stock, redis, config }) {
  const invalidateCatalog = () => bumpNamespaceVersion(redis, CATALOG_NS);

  async function hydrate(products) {
    const skus = await catalog.skusForProducts(products.map((p) => p.id));
    const stockRows = await stock.forSkus(skus.map((s) => s.id));
    return products.map((p) => toProduct(p, skus, stockRows));
  }

  return {
    async listProducts({ merchantId, cursor, limit, search }) {
      const version = await getNamespaceVersion(redis, CATALOG_NS);
      const key = `catalog:v${version}:${merchantId ?? 'all'}:${search ?? ''}:${cursor ?? 'first'}:${limit}`;
      const { value, cache } = await cacheAside({
        redis,
        key,
        ttlSeconds: config.catalogCacheTtlSeconds,
        enabled: config.catalogCacheEnabled && version !== 'unavailable',
        service: config.service,
        cache: 'catalog',
        loader: async () => {
          const rows = await catalog.listProducts({ merchantId, cursor, limit, search });
          const page = toPage(rows, limit);
          return { data: await hydrate(page.data), nextCursor: page.nextCursor };
        },
      });
      return { ...value, cache };
    },

    async getProduct(id) {
      const product = await catalog.findProduct(id);
      if (!product) throw errors.notFound('PRODUCT_NOT_FOUND', 'Product not found');
      const [hydrated] = await hydrate([product]);
      return hydrated;
    },

    async createProduct(user, input) {
      const merchantId = user.role === 'ADMIN' && input.merchantId ? input.merchantId : user.id;
      if (user.role === 'ADMIN' && !input.merchantId) {
        throw errors.badRequest('MERCHANT_REQUIRED', 'Admins must pass merchantId when creating a product');
      }
      const product = await knex.transaction(async (trx) => {
        const p = await catalog.insertProduct(
          {
            id: randomUUID(),
            merchant_id: merchantId,
            name: input.name,
            description: input.description ?? '',
            price: input.price,
            currency: input.currency,
          },
          trx,
        );
        for (const s of input.skus ?? []) {
          const sku = await insertSkuOrConflict(trx, p, s);
          const event = skuUpsertedEvent(p, sku);
          await addToOutbox(trx, event, { aggregateType: 'sku', aggregateId: sku.id });
        }
        return p;
      });
      await invalidateCatalog();
      return this.getProduct(product.id);
    },

    async updateProduct(user, id, patch) {
      const existing = await catalog.findProduct(id);
      if (!existing) throw errors.notFound('PRODUCT_NOT_FOUND', 'Product not found');
      assertCanManage(user, existing.merchant_id);
      await knex.transaction(async (trx) => {
        const updated = await catalog.updateProduct(id, patch, trx);
        // Name/price are part of the order-service read model; re-publish every SKU.
        if (patch.price !== undefined || patch.name !== undefined || patch.currency !== undefined) {
          for (const sku of await catalog.skusForProducts([id], trx)) {
            await addToOutbox(trx, skuUpsertedEvent(updated, sku), {
              aggregateType: 'sku',
              aggregateId: sku.id,
            });
          }
        }
      });
      await invalidateCatalog();
      return this.getProduct(id);
    },

    async createSku(user, { productId, code, attributes }) {
      const product = await catalog.findProduct(productId);
      if (!product) throw errors.notFound('PRODUCT_NOT_FOUND', 'Product not found');
      assertCanManage(user, product.merchant_id);
      const sku = await knex.transaction(async (trx) => {
        const s = await insertSkuOrConflict(trx, product, { code, attributes });
        await addToOutbox(trx, skuUpsertedEvent(product, s), { aggregateType: 'sku', aggregateId: s.id });
        return s;
      });
      await invalidateCatalog();
      return toSku(sku);
    },

    async createWarehouse(input) {
      return catalog.insertWarehouse({ id: randomUUID(), ...input });
    },
    listWarehouses: () => catalog.listWarehouses(),

    async setStock(user, { skuId, warehouseId, available }) {
      const sku = await catalog.findSku(skuId);
      if (!sku) throw errors.notFound('SKU_NOT_FOUND', 'SKU not found');
      const product = await catalog.findProduct(sku.product_id);
      assertCanManage(user, product.merchant_id);
      if (!(await catalog.findWarehouse(warehouseId)))
        throw errors.notFound('WAREHOUSE_NOT_FOUND', 'Warehouse not found');
      const row = await stock.upsertAvailable({ skuId, warehouseId, available });
      await invalidateCatalog();
      return {
        skuId: row.sku_id,
        warehouseId: row.warehouse_id,
        available: row.available,
        reserved: row.reserved,
      };
    },

    async getStock(skuOrCode) {
      const sku = /^[0-9a-f-]{36}$/i.test(skuOrCode)
        ? await catalog.findSku(skuOrCode)
        : await catalog.findSkuByCode(skuOrCode);
      if (!sku) throw errors.notFound('SKU_NOT_FOUND', 'SKU not found');
      const rows = await stock.forSkus([sku.id]);
      return toSku(sku, rows);
    },
  };

  async function insertSkuOrConflict(trx, product, { code, attributes }) {
    try {
      return await catalog.insertSku(
        { id: randomUUID(), product_id: product.id, code, attributes: attributes ?? {} },
        trx,
      );
    } catch (err) {
      if (err.code === '23505') throw errors.conflict('SKU_CODE_TAKEN', `SKU code "${code}" already exists`);
      throw err;
    }
  }
}
