import { randomUUID } from 'node:crypto';
import { applyKeyset } from '@shipstream/common';

/** @param {import('knex').Knex} knex */
export function createOrderRepository(knex) {
  return {
    async insert(trx, order, items) {
      await trx('orders').insert(order);
      await trx('order_items').insert(items);
      await trx('order_status_history').insert({
        id: randomUUID(),
        order_id: order.id,
        from_status: null,
        to_status: order.status,
        reason: 'Order placed',
      });
    },

    findById: (id, trx = knex) => trx('orders').where({ id }).first(),
    findByIdForUpdate: (trx, id) => trx('orders').where({ id }).forUpdate().first(),
    items: (orderIds, trx = knex) =>
      orderIds.length ? trx('order_items').whereIn('order_id', orderIds) : [],
    history: (orderId) => knex('order_status_history').where({ order_id: orderId }).orderBy('at', 'asc'),

    /**
     * Optimistic concurrency on `version` in addition to the row lock, so a stale read can
     * never overwrite a newer state.
     */
    async transition(trx, order, toStatus, { reason = null, cancelReason } = {}) {
      const patch = { status: toStatus, version: order.version + 1, updated_at: trx.fn.now() };
      if (cancelReason !== undefined) patch.cancel_reason = cancelReason;
      const affected = await trx('orders').where({ id: order.id, version: order.version }).update(patch);
      if (affected !== 1) throw new Error(`Concurrent update on order ${order.id}`);
      await trx('order_status_history').insert({
        id: randomUUID(),
        order_id: order.id,
        from_status: order.status,
        to_status: toStatus,
        reason,
      });
      return { ...order, ...patch, version: order.version + 1 };
    },

    list({ scope, status, from, to, cursor, limit }) {
      const q = knex('orders').select('*');
      if (scope.customerId) q.where({ customer_id: scope.customerId });
      if (scope.merchantId) q.where({ merchant_id: scope.merchantId });
      if (status) q.where({ status });
      if (from) q.where('created_at', '>=', from);
      if (to) q.where('created_at', '<=', to);
      return applyKeyset(q, { cursor, limit });
    },

    async statusCounts(scope) {
      const q = knex('orders').select('status').count({ count: '*' }).groupBy('status');
      if (scope.customerId) q.where({ customer_id: scope.customerId });
      if (scope.merchantId) q.where({ merchant_id: scope.merchantId });
      const rows = await q;
      return Object.fromEntries(rows.map((r) => [r.status, Number(r.count)]));
    },
  };
}
