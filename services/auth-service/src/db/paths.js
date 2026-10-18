import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

export const dbPaths = {
  migrationsDir: path.join(dir, 'migrations'),
  seedsDir: path.join(dir, 'seeds'),
};
