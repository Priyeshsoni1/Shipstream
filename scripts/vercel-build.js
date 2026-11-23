// Vercel build step: build the web app, then (if a database is configured) run every service's
// migrations against its own schema and load demo data. Safe to run on every deploy.
import { execSync } from 'node:child_process';

execSync('npm run web:build', { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });

if (!process.env.DATABASE_URL) {
  console.warn(
    'DATABASE_URL not set: skipping migrations (set it in Vercel → Settings → Environment Variables).',
  );
  process.exit(0);
}

const { createGateway } = await import('../serverless/src/gateway.js');
const gateway = createGateway({ mode: 'serverless' });
try {
  await gateway.migrateAll({ seed: process.env.SEED_DEMO_DATA !== 'false' });
  console.log('Migrations and demo seed complete');
} finally {
  await gateway.close();
}
