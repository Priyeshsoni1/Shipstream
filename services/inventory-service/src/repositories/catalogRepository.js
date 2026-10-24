import { applyKeyset } from '@shipstream/common';

/** @param {import('knex').Knex} knex */
export function createCatalogRepository(knex) {
  return {
    async insertProduct(row, trx = knex) {
      const [product] = await trx('products').insert(row).returning('*');
      return product;
    },
    findProduct: (id, trx = knex) => trx('products').where({ id }).first(),
    async updateProduct(id, patch, trx = knex) {
      const [product] = await trx('products')
        .where({ id })
        .update({ ...patch, updated_at: trx.fn.now() })
        .returning('*');
      return product;
    },
    listProducts({ merchantId, cursor, limit, search }) {
      const q = knex('products').select('*');
      if (merchantId) q.where({ merchant_id: merchantId });
      if (search) q.whereILike('name', `%${search}%`);
      return applyKeyset(q, { cursor, limit });
    },

    async insertSku(row, trx = knex) {
      const [sku] = await trx('skus').insert(row).returning('*');
      return sku;
    },
    findSku: (id, trx = knex) => trx('skus').where({ id }).first(),
    findSkuByCode: (code) => knex('skus').where({ code }).first(),
    skusForProducts: (productIds, trx = knex) =>
      productIds.length ? trx('skus').whereIn('product_id', productIds).orderBy('code') : [],

    async insertWarehouse(row) {
      const [wh] = await knex('warehouses').insert(row).returning('*');
      return wh;
    },
    listWarehouses: () => knex('warehouses').orderBy('name'),
    findWarehouse: (id) => knex('warehouses').where({ id }).first(),
  };
}
