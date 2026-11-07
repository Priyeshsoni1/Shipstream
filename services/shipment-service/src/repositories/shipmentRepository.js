/** @param {import('knex').Knex} knex */
export function createShipmentRepository(knex) {
  return {
    insert: (trx, row) => trx('shipments').insert(row),
    insertEvent: (trx, row) => trx('shipment_events').insert(row),
    findById: (id) => knex('shipments').where({ id }).first(),
    findByOrder: (orderId, trx = knex) => trx('shipments').where({ order_id: orderId }).first(),
    findByOrderForUpdate: (trx, orderId) => trx('shipments').where({ order_id: orderId }).forUpdate().first(),
    findByTrackingForUpdate: (trx, tn) => trx('shipments').where({ tracking_number: tn }).forUpdate().first(),
    findByTracking: (tn) => knex('shipments').where({ tracking_number: tn }).first(),
    events: (shipmentId) => knex('shipment_events').where({ shipment_id: shipmentId }).orderBy('seq', 'asc'),
    update: (trx, id, patch) =>
      trx('shipments')
        .where({ id })
        .update({ ...patch, updated_at: trx.fn.now() }),
    list({ customerId, merchantId, orderId, limit = 50 }) {
      const q = knex('shipments').select('*').orderBy('created_at', 'desc').limit(limit);
      if (customerId) q.where({ customer_id: customerId });
      if (merchantId) q.where({ merchant_id: merchantId });
      if (orderId) q.where({ order_id: orderId });
      return q;
    },

    /** @returns {Promise<boolean>} false when the carrier event id was already seen */
    async recordWebhook(trx, carrierEventId, payload) {
      const rows = await trx('carrier_webhook_events')
        .insert({ carrier_event_id: carrierEventId, payload })
        .onConflict('carrier_event_id')
        .ignore()
        .returning('carrier_event_id');
      return rows.length === 1;
    },
    setWebhookOutcome: (trx, carrierEventId, outcome) =>
      trx('carrier_webhook_events').where({ carrier_event_id: carrierEventId }).update({ outcome }),

    markOrderCancelled: (trx, orderId) =>
      trx('cancelled_orders').insert({ order_id: orderId }).onConflict('order_id').ignore(),
    isOrderCancelled: async (trx, orderId) =>
      Boolean(await trx('cancelled_orders').where({ order_id: orderId }).first()),
  };
}
