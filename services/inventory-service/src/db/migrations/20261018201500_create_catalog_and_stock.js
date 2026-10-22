/** @param {import('knex').Knex} knex */
export async function up(knex) {
  await knex.schema.createTable('products', (t) => {
    t.uuid('id').primary();
    t.uuid('merchant_id').notNullable();
    t.string('name', 200).notNullable();
    t.text('description').notNullable().defaultTo('');
    t.decimal('price', 12, 2).notNullable();
    t.string('currency', 3).notNullable().defaultTo('INR');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(
    'CREATE INDEX products_merchant_created_idx ON products (merchant_id, created_at DESC, id DESC)',
  );
  await knex.raw('CREATE INDEX products_created_idx ON products (created_at DESC, id DESC)');
  await knex.raw('ALTER TABLE products ADD CONSTRAINT products_price_positive CHECK (price > 0)');

  await knex.schema.createTable('skus', (t) => {
    t.uuid('id').primary();
    t.uuid('product_id').notNullable().references('id').inTable('products').onDelete('CASCADE');
    t.string('code', 64).notNullable().unique();
    t.jsonb('attributes').notNullable().defaultTo('{}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['product_id']);
  });

  await knex.schema.createTable('warehouses', (t) => {
    t.uuid('id').primary();
    t.string('name', 120).notNullable();
    t.string('city', 80).notNullable();
    t.string('pincode', 6).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('stock', (t) => {
    t.uuid('sku_id').notNullable().references('id').inTable('skus').onDelete('CASCADE');
    t.uuid('warehouse_id').notNullable().references('id').inTable('warehouses').onDelete('CASCADE');
    t.integer('available').notNullable().defaultTo(0);
    t.integer('reserved').notNullable().defaultTo(0);
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['sku_id', 'warehouse_id']);
  });
  // The database itself guarantees stock can never go negative, even if application logic is wrong.
  await knex.raw('ALTER TABLE stock ADD CONSTRAINT stock_available_non_negative CHECK (available >= 0)');
  await knex.raw('ALTER TABLE stock ADD CONSTRAINT stock_reserved_non_negative CHECK (reserved >= 0)');
}

/** @param {import('knex').Knex} knex */
export async function down(knex) {
  await knex.schema.dropTableIfExists('stock');
  await knex.schema.dropTableIfExists('warehouses');
  await knex.schema.dropTableIfExists('skus');
  await knex.schema.dropTableIfExists('products');
}
