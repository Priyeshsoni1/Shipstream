/** @param {import('knex').Knex} knex */
export function createStockRepository(knex) {
  return {
    async upsertAvailable({ skuId, warehouseId, available }) {
      const [row] = await knex('stock')
        .insert({ sku_id: skuId, warehouse_id: warehouseId, available, reserved: 0 })
        .onConflict(['sku_id', 'warehouse_id'])
        .merge({ available, updated_at: knex.fn.now() })
        .returning('*');
      return row;
    },
    forSkus: (skuIds, trx = knex) =>
      skuIds.length
        ? trx('stock')
            .join('warehouses', 'warehouses.id', 'stock.warehouse_id')
            .whereIn('stock.sku_id', skuIds)
            .select('stock.*', 'warehouses.name as warehouse_name', 'warehouses.city as warehouse_city')
            .orderBy(['stock.sku_id', 'warehouses.name'])
        : [],

    /** Warehouses that currently have enough stock for this SKU, fullest first. */
    candidates: (trx, skuId, quantity) =>
      trx('stock')
        .where({ sku_id: skuId })
        .andWhere('available', '>=', quantity)
        .orderBy([
          { column: 'available', order: 'desc' },
          { column: 'warehouse_id', order: 'asc' },
        ])
        .select('warehouse_id'),

    /**
     * The concurrency guarantee: one conditional UPDATE. Under concurrent transactions Postgres
     * re-checks `available >= qty` against the latest committed row, so stock can't oversell.
     * @returns {Promise<boolean>} true if reserved
     */
    async tryReserve(trx, { skuId, warehouseId, quantity }) {
      const affected = await trx('stock')
        .where({ sku_id: skuId, warehouse_id: warehouseId })
        .andWhere('available', '>=', quantity)
        .update({
          available: trx.raw('available - ?', [quantity]),
          reserved: trx.raw('reserved + ?', [quantity]),
          updated_at: trx.fn.now(),
        });
      return affected === 1;
    },

    release: (trx, { skuId, warehouseId, quantity }) =>
      trx('stock')
        .where({ sku_id: skuId, warehouse_id: warehouseId })
        .update({
          available: trx.raw('available + ?', [quantity]),
          reserved: trx.raw('greatest(reserved - ?, 0)', [quantity]),
          updated_at: trx.fn.now(),
        }),

    commit: (trx, { skuId, warehouseId, quantity }) =>
      trx('stock')
        .where({ sku_id: skuId, warehouse_id: warehouseId })
        .update({ reserved: trx.raw('greatest(reserved - ?, 0)', [quantity]), updated_at: trx.fn.now() }),

    async totalAvailable(trx, skuId) {
      const [row] = await trx('stock').where({ sku_id: skuId }).sum({ total: 'available' });
      return Number(row?.total ?? 0);
    },
  };
}
