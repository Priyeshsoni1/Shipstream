import { randomUUID } from 'node:crypto';
import { AppError, errors, getCorrelationId, toPage } from '@shipstream/common';
import { buildEvent, EVENTS, ORDER_STATUS as S } from '@shipstream/contracts';
import { addToOutbox } from '@shipstream/messaging';
import { sagaTransitions } from '@shipstream/metrics';
import { assertTransition } from '../domain/orderStateMachine.js';

const SERVICE = 'order-service';
const toPaise = (amount) => Math.round(Number(amount) * 100);
const fromPaise = (paise) => (paise / 100).toFixed(2);

export function toOrderDto(order, items = [], history) {
  const dto = {
    id: order.id,
    customerId: order.customer_id,
    customerEmail: order.customer_email,
    merchantId: order.merchant_id,
    status: order.status,
    totalAmount: order.total_amount,
    currency: order.currency,
    shippingAddress: order.shipping_address,
    cancelReason: order.cancel_reason,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    version: order.version,
    items: items
      .filter((i) => i.order_id === order.id)
      .map((i) => ({
        skuId: i.sku_id,
        skuCode: i.sku_code,
        productName: i.product_name,
        quantity: i.quantity,
        unitPrice: i.unit_price,
      })),
  };
  if (history) {
    dto.statusHistory = history.map((h) => ({
      from: h.from_status,
      to: h.to_status,
      reason: h.reason,
      at: h.at,
    }));
  }
  return dto;
}

/** Which orders a user may see. CUSTOMER → own, MERCHANT → own products, ADMIN → all. */
export function scopeFor(user) {
  if (user.role === 'CUSTOMER') return { customerId: user.id };
  if (user.role === 'MERCHANT') return { merchantId: user.id };
  return {};
}

function canSee(user, order) {
  const scope = scopeFor(user);
  if (scope.customerId) return order.customer_id === scope.customerId;
  if (scope.merchantId) return order.merchant_id === scope.merchantId;
  return true;
}

function errorResponse(err) {
  return {
    error: {
      code: err.code,
      message: err.message,
      details: err.details ?? {},
      correlationId: getCorrelationId(),
    },
  };
}

export function createOrderService({ knex, orders, skuCatalog, idempotency, logger }) {
  const event = (eventType, payload, correlationId = getCorrelationId()) =>
    buildEvent({ eventType, payload, producer: SERVICE, correlationId });
  const outbox = (trx, evt, orderId) =>
    addToOutbox(trx, evt, { aggregateType: 'order', aggregateId: orderId });

  async function transition(trx, order, to, opts) {
    assertTransition(order.status, to);
    const next = await orders.transition(trx, order, to, opts);
    sagaTransitions.inc({ service: SERVICE, to_status: to });
    return next;
  }

  /** Prices the cart from the local catalog read model. */
  async function priceCart(items) {
    const skuIds = [...new Set(items.map((i) => i.skuId))];
    const catalog = await skuCatalog.findMany(skuIds);
    const bySku = new Map(catalog.map((c) => [c.sku_id, c]));
    const missing = skuIds.filter((id) => !bySku.has(id));
    if (missing.length) {
      throw errors.unprocessable('ORDER_UNKNOWN_SKU', 'One or more SKUs are not available for ordering', {
        skuIds: missing,
      });
    }
    const merchants = new Set(catalog.map((c) => c.merchant_id));
    if (merchants.size > 1) {
      throw errors.unprocessable(
        'ORDER_MULTIPLE_MERCHANTS',
        'All items in an order must belong to the same merchant',
      );
    }
    const currencies = new Set(catalog.map((c) => c.currency));
    if (currencies.size > 1)
      throw errors.unprocessable('ORDER_MIXED_CURRENCY', 'All items must share a currency');

    let totalPaise = 0;
    const lines = items.map((i) => {
      const c = bySku.get(i.skuId);
      totalPaise += toPaise(c.price) * i.quantity;
      return { ...i, unitPrice: Number(c.price).toFixed(2), skuCode: c.code, productName: c.product_name };
    });
    return {
      lines,
      merchantId: catalog[0].merchant_id,
      currency: catalog[0].currency,
      total: fromPaise(totalPaise),
    };
  }

  async function createOrder(user, input, idemKey) {
    const priced = await priceCart(input.items);
    const orderId = randomUUID();
    const row = {
      id: orderId,
      customer_id: user.id,
      customer_email: user.email ?? null,
      merchant_id: priced.merchantId,
      status: S.PENDING,
      total_amount: priced.total,
      currency: priced.currency,
      shipping_address: input.shippingAddress,
    };
    const itemRows = priced.lines.map((l) => ({
      id: randomUUID(),
      order_id: orderId,
      sku_id: l.skuId,
      sku_code: l.skuCode,
      product_name: l.productName,
      quantity: l.quantity,
      unit_price: l.unitPrice,
    }));

    return knex.transaction(async (trx) => {
      await orders.insert(trx, row, itemRows);
      const created = event(EVENTS.ORDER_CREATED, {
        orderId,
        customerId: user.id,
        customerEmail: user.email ?? null,
        merchantId: priced.merchantId,
        items: priced.lines.map(({ skuId, quantity, unitPrice }) => ({ skuId, quantity, unitPrice })),
        totalAmount: priced.total,
        currency: priced.currency,
        shippingAddress: input.shippingAddress,
      });
      await outbox(trx, created, orderId);
      const order = await orders.findById(orderId, trx);
      const body = toOrderDto(order, itemRows);
      // Idempotency record completes in the same transaction as the order + event.
      await idempotency.complete(trx, { userId: user.id, key: idemKey, code: 201, body });
      sagaTransitions.inc({ service: SERVICE, to_status: S.PENDING });
      return body;
    });
  }

  return {
    /**
     * POST /orders with Idempotency-Key.
     * @returns {Promise<{ code: number, body: object, replayed: boolean }>}
     */
    async placeOrder(user, input, idemKey) {
      if (!['CUSTOMER', 'ADMIN'].includes(user.role)) {
        throw errors.forbidden('ORDER_FORBIDDEN', 'Only customers can place orders');
      }
      const begun = await idempotency.begin({ userId: user.id, key: idemKey, body: input });
      if (begun.state === 'replay') return { code: begun.code, body: begun.body, replayed: true };
      try {
        const body = await createOrder(user, input, idemKey);
        logger.info({ orderId: body.id, total: body.totalAmount }, 'Order placed');
        return { code: 201, body, replayed: false };
      } catch (err) {
        if (err instanceof AppError && err.status < 500) {
          // Deterministic business rejection: remember it so a retry gets the same answer.
          await idempotency.complete(knex, {
            userId: user.id,
            key: idemKey,
            code: err.status,
            body: errorResponse(err),
          });
          throw err;
        }
        await idempotency.abandon({ userId: user.id, key: idemKey }); // transient: let the client retry
        throw err;
      }
    },

    async list(user, { status, from, to, cursor, limit }) {
      const scope = scopeFor(user);
      const rows = await orders.list({ scope, status, from, to, cursor, limit });
      const page = toPage(rows, limit);
      const items = await orders.items(page.data.map((o) => o.id));
      return { data: page.data.map((o) => toOrderDto(o, items)), nextCursor: page.nextCursor };
    },

    async stats(user) {
      return { byStatus: await orders.statusCounts(scopeFor(user)) };
    },

    async get(user, id) {
      const order = await orders.findById(id);
      if (!order || !canSee(user, order)) throw errors.notFound('ORDER_NOT_FOUND', 'Order not found');
      const [items, history] = await Promise.all([orders.items([id]), orders.history(id)]);
      return toOrderDto(order, items, history);
    },

    async cancel(user, id, reason) {
      const result = await knex.transaction(async (trx) => {
        const order = await orders.findByIdForUpdate(trx, id);
        if (!order || !canSee(user, order)) throw errors.notFound('ORDER_NOT_FOUND', 'Order not found');
        const next = await transition(trx, order, S.CANCELLED, {
          reason: `Cancelled by ${user.role.toLowerCase()}: ${reason}`,
          cancelReason: reason,
        });
        await outbox(
          trx,
          event(EVENTS.ORDER_CANCELLED, {
            orderId: id,
            customerId: order.customer_id,
            customerEmail: order.customer_email,
            previousStatus: order.status,
            reason,
          }),
          id,
        );
        return next;
      });
      logger.info({ orderId: id }, 'Order cancelled');
      return this.get(user, result.id);
    },

    // ---- saga reactions (called inside the consumer's idempotent transaction) ----

    async onInventoryReserved(trx, evt) {
      const { orderId, reservationId, lines } = evt.payload;
      const order = await orders.findByIdForUpdate(trx, orderId);
      if (!order) throw new Error(`Order ${orderId} not found yet`); // retry: order row may not be visible yet
      if (order.status === S.CANCELLED) {
        // Reservation raced a cancellation: ask inventory to release it again.
        await outbox(
          trx,
          event(
            EVENTS.ORDER_CANCELLED,
            {
              orderId,
              customerId: order.customer_id,
              customerEmail: order.customer_email,
              previousStatus: S.CANCELLED,
              reason: order.cancel_reason ?? 'Cancelled',
              compensating: true,
            },
            evt.correlationId,
          ),
          orderId,
        );
        return;
      }
      if (order.status !== S.PENDING) return; // already handled
      await transition(trx, order, S.CONFIRMED, { reason: 'Stock reserved' });
      const items = await orders.items([orderId], trx);
      await outbox(
        trx,
        event(
          EVENTS.ORDER_CONFIRMED,
          {
            orderId,
            customerId: order.customer_id,
            customerEmail: order.customer_email,
            merchantId: order.merchant_id,
            reservationId,
            originWarehouseId: lines[0].warehouseId,
            items: items.map((i) => ({
              skuId: i.sku_id,
              quantity: i.quantity,
              unitPrice: Number(i.unit_price).toFixed(2),
            })),
            totalAmount: Number(order.total_amount).toFixed(2),
            currency: order.currency,
            shippingAddress: order.shipping_address,
          },
          evt.correlationId,
        ),
        orderId,
      );
    },

    async onInventoryRejected(trx, evt) {
      const { orderId, insufficient } = evt.payload;
      const order = await orders.findByIdForUpdate(trx, orderId);
      if (!order) throw new Error(`Order ${orderId} not found yet`);
      if (order.status !== S.PENDING) return;
      const skus = insufficient
        .map((i) => `${i.skuId.slice(0, 8)} (wanted ${i.requested}, had ${i.available})`)
        .join(', ');
      const reason = `Insufficient stock: ${skus}`.slice(0, 500);
      await transition(trx, order, S.CANCELLED, { reason, cancelReason: reason });
      await outbox(
        trx,
        event(
          EVENTS.ORDER_CANCELLED,
          {
            orderId,
            customerId: order.customer_id,
            customerEmail: order.customer_email,
            previousStatus: S.PENDING,
            reason,
          },
          evt.correlationId,
        ),
        orderId,
      );
    },

    async onShipmentStatusChanged(trx, evt) {
      const { orderId, toStatus, occurredAt } = evt.payload;
      let order = await orders.findByIdForUpdate(trx, orderId);
      if (!order) throw new Error(`Order ${orderId} not found yet`);
      if ([S.CANCELLED, S.DELIVERED, S.RETURNED].includes(order.status)) return;

      const moving = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED_ATTEMPT', 'DELIVERED', 'RTO'];
      if (moving.includes(toStatus) && order.status === S.CONFIRMED) {
        order = await transition(trx, order, S.SHIPPED, {
          reason: `Handed to courier (${toStatus.toLowerCase().replace(/_/g, ' ')})`,
        });
      }
      if (toStatus === 'DELIVERED') {
        await transition(trx, order, S.DELIVERED, { reason: 'Delivered to customer' });
        await outbox(
          trx,
          event(
            EVENTS.ORDER_DELIVERED,
            { orderId, customerId: order.customer_id, deliveredAt: occurredAt },
            evt.correlationId,
          ),
          orderId,
        );
      } else if (toStatus === 'RTO') {
        const reason = 'Returned to origin after failed delivery attempts';
        await transition(trx, order, S.RETURNED, { reason });
        await outbox(
          trx,
          event(EVENTS.ORDER_RETURNED, { orderId, customerId: order.customer_id, reason }, evt.correlationId),
          orderId,
        );
      }
    },

    async onSkuUpserted(trx, evt) {
      const p = evt.payload;
      await skuCatalog.upsert(trx, {
        sku_id: p.skuId,
        product_id: p.productId,
        merchant_id: p.merchantId,
        code: p.code,
        product_name: p.productName,
        price: p.price,
        currency: p.currency,
      });
    },
  };
}
