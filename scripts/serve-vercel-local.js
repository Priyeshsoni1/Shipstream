// Runs the exact Vercel function (api/index.js) on a plain Node HTTP server, in serverless mode
// (no background workers, work driven by the pump). Useful to reproduce Vercel behaviour locally.
//   node scripts/serve-vercel-local.js   → http://localhost:8081
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const { getGateway } = await import('../serverless/src/vercel.js');
const { default: handler } = await import('../api/index.js');

await getGateway().migrateAll({ seed: process.env.SEED_DEMO_DATA !== 'false' });

const port = Number(process.env.PORT ?? 8081);
http
  .createServer(handler)
  .listen(port, () => console.log(`Serverless gateway (Vercel mode) on http://localhost:${port}`));
