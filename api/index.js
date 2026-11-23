// Vercel Serverless Function: the whole ShipStream API behind one entry point.
import { waitUntil } from '@vercel/functions';
import { getGateway, restoreOriginalUrl } from '../serverless/src/vercel.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export default function handler(req, res) {
  restoreOriginalUrl(req);
  const gateway = getGateway();

  // After any write, keep the function alive briefly to push the saga forward
  // (relay outboxes → deliver events → run handlers), without delaying the response.
  if (MUTATING.has(req.method) && !req.url.startsWith('/api/system/pump')) {
    res.on('finish', () => waitUntil(gateway.pump({ budgetMs: 10000 }).catch(() => {})));
  }
  return gateway.app(req, res);
}
