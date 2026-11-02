/** @param {import('knex').Knex} knex */
export function createReservationRepository(knex) {
  return {
    findByOrderForUpdate: (trx, orderId) =>
      trx('reservations').where({ order_id: orderId }).forUpdate().first(),
    async findByOrder(orderId) {
      const reservation = await knex('reservations').where({ order_id: orderId }).first();
      if (!reservation) return null;
      const lines = await knex('reservation_lines')
        .where({ reservation_id: reservation.id })
        .orderBy('sku_id');
      return { ...reservation, lines };
    },
    linesFor: (trx, reservationId) =>
      trx('reservation_lines').where({ reservation_id: reservationId }).orderBy(['sku_id', 'warehouse_id']),
    async create(trx, { id, orderId, lines }) {
      await trx('reservations').insert({ id, order_id: orderId, status: 'RESERVED' });
      await trx('reservation_lines').insert(
        lines.map((l) => ({
          reservation_id: id,
          sku_id: l.skuId,
          warehouse_id: l.warehouseId,
          quantity: l.quantity,
        })),
      );
    },
    setStatus: (trx, id, status, releaseReason = null) =>
      trx('reservations')
        .where({ id })
        .update({ status, release_reason: releaseReason, updated_at: trx.fn.now() }),
  };
}
