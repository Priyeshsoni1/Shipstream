// k6: heavy reads on the public tracking endpoint. Run twice to measure the cache:
//   1) stack started with TRACKING_CACHE_ENABLED=false   → k6 run -e LABEL=no-cache load-tests/track-shipments.js
//   2) stack started with TRACKING_CACHE_ENABLED=true    → k6 run -e LABEL=cache    load-tests/track-shipments.js
// Needs a few shipments to exist (npm run seed:demo). Disable the per-IP limiter for this run
// (RATE_LIMIT_ENABLED=false) — all k6 traffic comes from one IP.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';
const hits = new Counter('cache_hits');

export const options = {
  scenarios: {
    reads: { executor: 'constant-vus', vus: Number(__ENV.VUS || 100), duration: __ENV.DURATION || '1m' },
  },
  thresholds: { http_req_failed: ['rate<0.01'] },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const login = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({ email: 'admin@shipstream.dev', password: 'Admin@12345' }),
    {
      headers: { 'Content-Type': 'application/json' },
    },
  );
  const shipments = http
    .get(`${BASE}/api/shipments`, { headers: { Authorization: `Bearer ${login.json('accessToken')}` } })
    .json('data');
  if (!shipments.length) throw new Error('No shipments found — run npm run seed:demo first');
  return { tns: shipments.slice(0, 20).map((s) => s.trackingNumber) };
}

export default function (data) {
  const tn = data.tns[Math.floor(Math.random() * data.tns.length)];
  const res = http.get(`${BASE}/api/shipments/track/${tn}`, { tags: { name: 'track' } });
  check(res, { 'tracking ok': (r) => r.status === 200 });
  if (res.headers['X-Cache'] === 'HIT') hits.add(1);
}
