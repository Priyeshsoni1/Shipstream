/** Local SKU read model maintained from inventory.sku_upserted events. */
export function createSkuCatalogRepository(knex) {
  return {
    findMany: (skuIds) => knex('sku_catalog').whereIn('sku_id', skuIds),
    upsert: (trx, row) =>
      trx('sku_catalog')
        .insert({ ...row, updated_at: trx.fn.now() })
        .onConflict('sku_id')
        .merge(['product_id', 'merchant_id', 'code', 'product_name', 'price', 'currency', 'updated_at']),
  };
}
