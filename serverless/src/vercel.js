import { createGateway } from './gateway.js';

let gateway = null;

/** One gateway per warm function instance; connections are reused across invocations. */
export function getGateway() {
  if (!gateway) gateway = createGateway({ mode: 'serverless' });
  return gateway;
}

/**
 * vercel.json rewrites /api/(.*) to /api?__path=$1. Restore the original URL so Express routing
 * sees /api/orders/... exactly as it would behind Nginx.
 */
export function restoreOriginalUrl(req) {
  const url = new URL(req.url, 'http://internal');
  const path = url.searchParams.get('__path');
  if (path === null) return;
  url.searchParams.delete('__path');
  const qs = url.searchParams.toString();
  req.url = `/api/${path}${qs ? `?${qs}` : ''}`;
}
