// Runs every service's migrations (and seeds when RUN_SEEDS=true) against the
// database-per-service layout used by `npm run dev`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const base = process.env.POSTGRES_BASE_URL ?? 'postgres://shipstream:shipstream@localhost:5432';

const services = {
  'auth-service': 'auth_db',
  'inventory-service': 'inventory_db',
  'order-service': 'orders_db',
  'shipment-service': 'shipments_db',
  'notification-service': 'notifications_db',
};

for (const [svc, db] of Object.entries(services)) {
  console.log(`→ ${svc}`);
  execFileSync(process.execPath, ['src/db/migrate.js'], {
    cwd: path.join(root, 'services', svc),
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: `${base}/${db}`, DB_SCHEMA: 'public' },
  });
}
