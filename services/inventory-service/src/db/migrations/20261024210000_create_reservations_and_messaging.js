import { createOutboxTable, createProcessedEventsTable } from '@shipstream/messaging';

/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.schema.createTable('reservations', (t) => {
    t.uuid('id').primary();
    t.uuid('order_id').notNullable().unique();
    t.enu('status', ['RESERVED', 'RELEASED', 'COMMITTED'], { useNative: false }).notNullable();
    t.string('release_reason', 120).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('reservation_lines', (t) => {
    t.uuid('reservation_id').notNullable().references('id').inTable('reservations').onDelete('CASCADE');
    t.uuid('sku_id').notNullable();
    t.uuid('warehouse_id').notNullable();
    t.integer('quantity').notNullable();
    t.primary(['reservation_id', 'sku_id', 'warehouse_id']);
  });

  await createOutboxTable(knex);
  await createProcessedEventsTable(knex);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTableIfExists('processed_events');
  await knex.schema.dropTableIfExists('outbox');
  await knex.schema.dropTableIfExists('reservation_lines');
  await knex.schema.dropTableIfExists('reservations');
}
