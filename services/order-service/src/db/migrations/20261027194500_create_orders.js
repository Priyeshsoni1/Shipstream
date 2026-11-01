import { createOutboxTable, createProcessedEventsTable } from '@shipstream/messaging';

const STATUSES = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'];

/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.schema.createTable('orders', (t) => {
    t.uuid('id').primary();
    t.uuid('customer_id').notNullable();
    t.string('customer_email', 254).nullable();
    t.uuid('merchant_id').notNullable();
    t.enu('status', STATUSES, { useNative: false }).notNullable();
    t.decimal('total_amount', 12, 2).notNullable();
    t.string('currency', 3).notNullable();
    t.jsonb('shipping_address').notNullable();
    t.string('cancel_reason', 500).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('version').notNullable().defaultTo(0);
  });
  await knex.raw(
    'CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC, id DESC)',
  );
  await knex.raw(
    'CREATE INDEX orders_merchant_created_idx ON orders (merchant_id, created_at DESC, id DESC)',
  );
  await knex.raw('CREATE INDEX orders_created_idx ON orders (created_at DESC, id DESC)');
  await knex.raw('CREATE INDEX orders_status_idx ON orders (status)');

  await knex.schema.createTable('order_items', (t) => {
    t.uuid('id').primary();
    t.uuid('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE');
    t.uuid('sku_id').notNullable();
    t.string('sku_code', 64).notNullable();
    t.string('product_name', 200).notNullable();
    t.integer('quantity').notNullable();
    t.decimal('unit_price', 12, 2).notNullable();
    t.index(['order_id']);
  });

  await knex.schema.createTable('order_status_history', (t) => {
    t.uuid('id').primary();
    t.uuid('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE');
    t.string('from_status', 20).nullable();
    t.string('to_status', 20).notNullable();
    t.string('reason', 500).nullable();
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['order_id', 'at']);
  });

  await knex.schema.createTable('idempotency_keys', (t) => {
    t.uuid('key').notNullable();
    t.uuid('user_id').notNullable();
    t.string('request_hash', 64).notNullable();
    t.enu('status', ['IN_PROGRESS', 'COMPLETED'], { useNative: false }).notNullable();
    t.integer('response_code').nullable();
    t.jsonb('response_body').nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('completed_at', { useTz: true }).nullable();
    t.primary(['user_id', 'key']);
    t.index(['created_at']);
  });

  // Local read model of the inventory catalog, fed by inventory.sku_upserted events.
  // Lets order-service price and validate orders without a synchronous call.
  await knex.schema.createTable('sku_catalog', (t) => {
    t.uuid('sku_id').primary();
    t.uuid('product_id').notNullable();
    t.uuid('merchant_id').notNullable();
    t.string('code', 64).notNullable();
    t.string('product_name', 200).notNullable();
    t.decimal('price', 12, 2).notNullable();
    t.string('currency', 3).notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await createOutboxTable(knex);
  await createProcessedEventsTable(knex);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  for (const table of [
    'processed_events',
    'outbox',
    'sku_catalog',
    'idempotency_keys',
    'order_status_history',
    'order_items',
    'orders',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
}
