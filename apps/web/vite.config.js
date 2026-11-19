import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A stray NODE_ENV=development (e.g. from .env) would otherwise ship React's dev build.
if (process.argv.includes('build')) process.env.NODE_ENV = 'production';

// Dev: proxy /api to the gateway. Default is Nginx (docker compose) on :8080;
// set VITE_API_TARGET=http://localhost:8081 for the local Vercel-mode server.
const target = process.env.VITE_API_TARGET ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': { target, changeOrigin: true } } },
  build: { outDir: 'dist', sourcemap: false },
});
