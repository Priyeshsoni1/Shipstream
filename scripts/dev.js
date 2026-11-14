// Runs every service as its own Node process (true microservices, no Docker needed).
// Requires Postgres (with the 5 databases from scripts/create-dbs.sql), Redis and RabbitMQ.
//   npm run dev
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const base = process.env.POSTGRES_BASE_URL ?? 'postgres://shipstream:shipstream@localhost:5432';
const services = [
  { name: 'auth-service', port: 3001, db: 'auth_db', color: 35 },
  { name: 'order-service', port: 3002, db: 'orders_db', color: 34 },
  { name: 'inventory-service', port: 3003, db: 'inventory_db', color: 33 },
  { name: 'shipment-service', port: 3004, db: 'shipments_db', color: 36 },
  { name: 'notification-service', port: 3005, db: 'notifications_db', color: 32 },
  { name: 'carrier-simulator', port: 3006, color: 37 },
];

const children = [];

function run(svc, script) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PORT: String(svc.port),
      DB_SCHEMA: 'public',
      ...(svc.db ? { DATABASE_URL: `${base}/${svc.db}` } : {}),
      CARRIER_WEBHOOK_URL: process.env.CARRIER_WEBHOOK_URL ?? 'http://localhost:3004/webhooks/carrier',
    };
    const child = spawn(process.execPath, [script], { cwd: path.join(root, 'services', svc.name), env });
    const tag = `\x1b[${svc.color}m[${svc.name}]\x1b[0m`;
    const pipe = (stream) =>
      stream.on('data', (d) =>
        String(d)
          .split('\n')
          .filter(Boolean)
          .forEach((line) => console.log(`${tag} ${line}`)),
      );
    pipe(child.stdout);
    pipe(child.stderr);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${svc.name} ${script} exited ${code}`)),
    );
    if (script.endsWith('server.js')) children.push(child);
  });
}

for (const svc of services.filter((s) => s.db)) await run(svc, 'src/db/migrate.js');
for (const svc of services) run(svc, 'src/server.js').catch((err) => console.error(err.message));

const stop = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
