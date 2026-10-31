import { createHash } from 'node:crypto';
import { buildEvent, DEMO_IDS, EVENTS } from '@shipstream/contracts';

/** Deterministic UUID (v5-style) so the seed is idempotent across restarts. */
function stableId(name) {
  const h = createHash('sha1').update(`shipstream:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const WAREHOUSES = [
  { id: DEMO_IDS.warehouseMumbaiId, name: 'Bhiwandi Fulfilment Centre', city: 'Mumbai', pincode: '421302' },
  { id: DEMO_IDS.warehouseDelhiId, name: 'Gurugram Hub', city: 'Delhi NCR', pincode: '122001' },
  { id: DEMO_IDS.warehouseBengaluruId, name: 'Hoskote Mega DC', city: 'Bengaluru', pincode: '562114' },
];

const PRODUCTS = [
  {
    name: 'Aurora Wireless Earbuds',
    description: 'ANC earbuds with 32h battery and low-latency gaming mode.',
    price: '2499.00',
    skus: [
      { code: 'AUR-EB-BLK', attributes: { color: 'Midnight Black' }, stock: [120, 60, 80] },
      { code: 'AUR-EB-WHT', attributes: { color: 'Pearl White' }, stock: [40, 25, 30] },
    ],
  },
  {
    name: 'Terra Steel Bottle 1L',
    description: 'Double-wall vacuum insulated, keeps drinks cold for 24h.',
    price: '799.00',
    skus: [{ code: 'TER-BTL-1L', attributes: { capacity: '1L' }, stock: [300, 150, 200] }],
  },
  {
    name: 'Nimbus Running Shoes',
    description: 'Lightweight daily trainer with responsive foam.',
    price: '3999.00',
    skus: [
      { code: 'NIM-RUN-08', attributes: { size: 8 }, stock: [20, 10, 15] },
      { code: 'NIM-RUN-09', attributes: { size: 9 }, stock: [25, 12, 18] },
      { code: 'NIM-RUN-10', attributes: { size: 10 }, stock: [10, 5, 8] },
    ],
  },
  {
    name: 'Lumen Desk Lamp',
    description: 'Dimmable LED lamp with wireless charging base.',
    price: '1899.00',
    skus: [{ code: 'LUM-LAMP-01', attributes: { finish: 'Matte Graphite' }, stock: [60, 30, 45] }],
  },
  {
    name: 'Atlas Travel Backpack 30L',
    description: 'Water-resistant, cabin-size, laptop sleeve up to 16".',
    price: '2299.00',
    skus: [{ code: 'ATL-BP-30', attributes: { capacity: '30L' }, stock: [80, 40, 50] }],
  },
  {
    name: 'Limited Edition Mechanical Keyboard',
    description: 'Hot-swappable 75% board. Only 3 units in stock — great for testing rejections.',
    price: '8999.00',
    skus: [{ code: 'LTD-KB-75', attributes: { switches: 'Linear' }, stock: [3, 0, 0] }],
  },
];

export async function seed(knex) {
  await knex('warehouses').insert(WAREHOUSES).onConflict('id').ignore();

  for (const p of PRODUCTS) {
    const productId = stableId(`product:${p.name}`);
    const product = {
      id: productId,
      merchant_id: DEMO_IDS.merchantUserId,
      name: p.name,
      description: p.description,
      price: p.price,
      currency: 'INR',
    };
    await knex('products').insert(product).onConflict('id').ignore();

    for (const s of p.skus) {
      const skuId = stableId(`sku:${s.code}`);
      const inserted = await knex('skus')
        .insert({ id: skuId, product_id: productId, code: s.code, attributes: s.attributes })
        .onConflict('code')
        .ignore()
        .returning('id');
      if (inserted.length === 0) continue; // already seeded

      const rows = WAREHOUSES.map((w, i) => ({
        sku_id: skuId,
        warehouse_id: w.id,
        available: s.stock[i],
        reserved: 0,
      }));
      await knex('stock').insert(rows).onConflict(['sku_id', 'warehouse_id']).ignore();

      // Publish through the outbox so order-service learns about the SKU, exactly like the API path.
      const event = buildEvent({
        eventType: EVENTS.INVENTORY_SKU_UPSERTED,
        producer: 'inventory-service',
        payload: {
          skuId,
          productId,
          merchantId: product.merchant_id,
          code: s.code,
          productName: p.name,
          price: p.price,
          currency: 'INR',
        },
      });
      await knex('outbox').insert({
        id: event.eventId,
        aggregate_type: 'sku',
        aggregate_id: skuId,
        event_type: event.eventType,
        payload: event.payload,
        headers: {
          correlationId: event.correlationId,
          producer: event.producer,
          eventVersion: event.eventVersion,
          occurredAt: event.occurredAt,
        },
      });
    }
  }
}
