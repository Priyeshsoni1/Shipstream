// k6: sudden spike. Shows (1) the Redis limiter returning clean 429s with Retry-After and
// (2) the queues absorbing the burst — watch "Queue depth" and "Outbox pending" in Grafana recover.
//   k6 run -e BASE_URL=http://localhost:8080 load-tests/spike.js   (rate limiting ENABLED)
import http from 'k6/http';
import { check } from 'k6';
import { Rate } from 'k6/metrics';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';
const limited = new Rate('rate_limited');

export const options = {
  scenarios: {
    spike: {
      executor: 'ramping-arrival-rate',
      startRate: 10,
      timeUnit: '1s',
      preAllocatedVUs: 200,
      maxVUs: 500,
      stages: [
        { duration: '20s', target: 10 },
        { duration: '10s', target: 400 },
        { duration: '30s', target: 400 },
        { duration: '20s', target: 10 },
      ],
    },
  },
  thresholds: {
    // Only 201 and 429 are acceptable answers under a spike; anything else is a real failure.
    checks: ['rate>0.99'],
  },
};

export function setup() {
  const tokens = [];
  for (let i = 0; i < 20; i += 1) {
    const email = `spike-${Date.now()}-${i}@k6.test`;
    const res = http.post(
      `${BASE}/api/auth/register`,
      JSON.stringify({ email, password: 'Passw0rd!', name: `Spike ${i}` }),
      {
        headers: { 'Content-Type': 'application/json' },
      },
    );
    if (res.status === 201) tokens.push(res.json('accessToken'));
  }
  const products = http.get(`${BASE}/api/inventory/products?limit=50`).json('data');
  return { tokens, skuId: products.flatMap((p) => p.skus).find((s) => s.code === 'TER-BTL-1L').id };
}

export default function (data) {
  const token = data.tokens[Math.floor(Math.random() * data.tokens.length)];
  const res = http.post(
    `${BASE}/api/orders`,
    JSON.stringify({
      items: [{ skuId: data.skuId, quantity: 1 }],
      shippingAddress: {
        name: 'Spike',
        line1: '1 Rush Rd',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
      },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': uuidv4(),
      },
    },
  );
  limited.add(res.status === 429);
  check(res, {
    'created or cleanly limited': (r) => r.status === 201 || r.status === 429,
    '429 carries Retry-After': (r) => r.status !== 429 || Boolean(r.headers['Retry-After']),
  });
}
