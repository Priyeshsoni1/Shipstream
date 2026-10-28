/** Shared table definitions, reused by every service's migrations. */

/** @param {import('knex').Knex} knex */
export async function createOutboxTable(knex) {
  await knex.schema.createTable('outbox', (t) => {
    t.uuid('id').primary();
    t.string('aggregate_type', 64).notNullable();
    t.uuid('aggregate_id').notNullable();
    t.string('event_type', 64).notNullable();
    t.jsonb('payload').notNullable();
    t.jsonb('headers').notNullable().defaultTo('{}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('published_at', { useTz: true }).nullable();
    t.integer('attempts').notNullable().defaultTo(0);
    t.text('last_error').nullable();
  });
  await knex.raw('CREATE INDEX outbox_unpublished_idx ON outbox (created_at) WHERE published_at IS NULL');
  await knex.raw(
    'CREATE INDEX outbox_published_at_idx ON outbox (published_at) WHERE published_at IS NOT NULL',
  );
}

/** @param {import('knex').Knex} knex */
export async function createProcessedEventsTable(knex) {
  await knex.schema.createTable('processed_events', (t) => {
    t.uuid('event_id').primary();
    t.string('event_type', 64).notNullable();
    t.timestamp('processed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
}
