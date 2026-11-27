// k6: sustained order creation with unique Idempotency-Keys.
//   k6 run -e BASE_URL=http://localhost:8080 -e VUS=50 load-tests/create-orders.js
// Rate limits: run the stack with RATE_LIMIT_ENABLED=false (or raise API_RATE_LIMIT_PER_MIN) so you
// measure throughput, not the limiter. spike.js exercises the limiter on purpose.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';
const VUS = Number(__ENV.VUS || 50);

export const options = {
  scenarios: {
    orders: {
      executor: 'ramping-vus',
      stages: [
        { duration: '30s', target: VUS },
        { duration: '2m', target: VUS },
        { duration: '15s', target: 0 },
      ],
    },
  },
  thresholds: {
    'http_req_duration{name:create_order}': ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const login = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({ email: 'customer@shipstream.dev', password: 'Customer@12345' }),
    {
      headers: { 'Content-Type': 'application/json' },
    },
  );
  const products = http.get(`${BASE}/api/inventory/products?limit=50`).json('data');
  // Big stock bottle SKU so orders confirm instead of being rejected.
  const skus = products
    .flatMap((p) => p.skus)
    .filter((s) => s.code === 'TER-BTL-1L' || s.code === 'ATL-BP-30');
  return { token: login.json('accessToken'), skuIds: skus.map((s) => s.id) };
}

export default function (data) {
  const body = JSON.stringify({
    items: [{ skuId: data.skuIds[Math.floor(Math.random() * data.skuIds.length)], quantity: 1 }],
    shippingAddress: {
      name: 'k6 User',
      line1: '1 Load St',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
    },
  });
  const res = http.post(`${BASE}/api/orders`, body, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.token}`,
      'Idempotency-Key': uuidv4(),
    },
    tags: { name: 'create_order' },
  });
  check(res, { 'order created': (r) => r.status === 201 });
  sleep(0.2);
}
