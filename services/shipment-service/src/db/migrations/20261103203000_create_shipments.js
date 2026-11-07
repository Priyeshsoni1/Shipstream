import { createOutboxTable, createProcessedEventsTable } from '@shipstream/messaging';

const STATUSES = [
  'CREATED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'FAILED_ATTEMPT',
  'DELIVERED',
  'RTO',
  'CANCELLED',
];

/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.schema.createTable('shipments', (t) => {
    t.uuid('id').primary();
    t.uuid('order_id').notNullable().unique();
    t.string('tracking_number', 20).notNullable().unique();
    t.string('carrier', 60).notNullable();
    t.enu('status', STATUSES, { useNative: false }).notNullable();
    t.integer('last_event_seq').notNullable().defaultTo(0);
    t.uuid('origin_warehouse_id').notNullable();
    t.jsonb('destination').notNullable();
    t.uuid('customer_id').notNullable();
    t.string('customer_email', 254).nullable();
    t.uuid('merchant_id').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('CREATE INDEX shipments_customer_created_idx ON shipments (customer_id, created_at DESC)');
  await knex.raw('CREATE INDEX shipments_merchant_created_idx ON shipments (merchant_id, created_at DESC)');

  await knex.schema.createTable('shipment_events', (t) => {
    t.uuid('id').primary();
    t.uuid('shipment_id').notNullable().references('id').inTable('shipments').onDelete('CASCADE');
    t.string('status', 20).notNullable();
    t.string('location', 120).nullable();
    t.integer('seq').notNullable();
    t.timestamp('occurred_at', { useTz: true }).notNullable();
    t.timestamp('recorded_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['shipment_id', 'seq']);
  });

  // Every inbound carrier webhook, deduplicated by the carrier's own event id.
  await knex.schema.createTable('carrier_webhook_events', (t) => {
    t.string('carrier_event_id', 100).primary();
    t.jsonb('payload').notNullable();
    t.string('outcome', 40).notNullable().defaultTo('received');
    t.timestamp('received_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Tombstones for orders cancelled before a shipment existed (guards against late order.confirmed).
  await knex.schema.createTable('cancelled_orders', (t) => {
    t.uuid('order_id').primary();
    t.timestamp('cancelled_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await createOutboxTable(knex);
  await createProcessedEventsTable(knex);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  for (const table of [
    'processed_events',
    'outbox',
    'cancelled_orders',
    'carrier_webhook_events',
    'shipment_events',
    'shipments',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
}
