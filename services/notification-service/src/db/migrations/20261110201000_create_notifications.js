import { createProcessedEventsTable } from '@shipstream/messaging';

/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.schema.createTable('notifications', (t) => {
    t.uuid('id').primary();
    t.uuid('user_id').notNullable();
    t.string('recipient', 254).nullable();
    t.enu('channel', ['EMAIL'], { useNative: false }).notNullable().defaultTo('EMAIL');
    t.string('template', 60).notNullable();
    t.string('subject', 200).notNullable();
    t.jsonb('payload').notNullable();
    t.uuid('source_event_id').notNullable().unique();
    t.enu('status', ['PENDING', 'SENT', 'FAILED'], { useNative: false }).notNullable().defaultTo('PENDING');
    t.integer('attempts').notNullable().defaultTo(0);
    t.text('last_error').nullable();
    t.timestamp('next_attempt_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('sent_at', { useTz: true }).nullable();
    t.string('preview_url', 500).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(
    'CREATE INDEX notifications_user_created_idx ON notifications (user_id, created_at DESC, id DESC)',
  );
  await knex.raw(
    "CREATE INDEX notifications_due_idx ON notifications (next_attempt_at) WHERE status = 'PENDING'",
  );
  await createProcessedEventsTable(knex);
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTableIfExists('processed_events');
  await knex.schema.dropTableIfExists('notifications');
}
