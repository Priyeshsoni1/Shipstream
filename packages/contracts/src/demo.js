/**
 * Stable IDs for demo data so seeds in different services can reference each other
 * without any cross-service calls.
 */
export const DEMO_IDS = Object.freeze({
  adminUserId: 'a0000000-0000-4000-8000-000000000001',
  merchantUserId: 'a0000000-0000-4000-8000-000000000002',
  customerUserId: 'a0000000-0000-4000-8000-000000000003',
  warehouseMumbaiId: 'b0000000-0000-4000-8000-000000000001',
  warehouseDelhiId: 'b0000000-0000-4000-8000-000000000002',
  warehouseBengaluruId: 'b0000000-0000-4000-8000-000000000003',
});

export const DEMO_EMAILS = Object.freeze({
  admin: 'admin@shipstream.dev',
  merchant: 'merchant@shipstream.dev',
  customer: 'customer@shipstream.dev',
});
