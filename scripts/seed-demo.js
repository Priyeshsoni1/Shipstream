// Creates demo orders in several states through the public API, so a fresh deployment has
// something to show. Users, warehouses and products are created by service seeds on startup.
//   BASE_URL=http://localhost:8080 npm run seed:demo
//   BASE_URL=https://your-app.vercel.app npm run seed:demo
import { randomUUID } from 'node:crypto';

const BASE = (process.env.BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const pump = () => fetch(`${BASE}/api/system/pump`, { method: 'POST' }).catch(() => {});

const address = {
  name: 'Chitra Customer',
  line1: '14 Residency Road',
  city: 'Bengaluru',
  state: 'Karnataka',
  pincode: '560025',
  phone: '9812345678',
};

const login = await call('/api/auth/login', {
  method: 'POST',
  body: { email: 'customer@shipstream.dev', password: 'Customer@12345' },
});
const token = login.accessToken;
const catalog = await call('/api/inventory/products?limit=50');
const sku = (code) => catalog.data.flatMap((p) => p.skus).find((s) => s.code === code)?.id;

const plans = [
  { items: [{ skuId: sku('AUR-EB-BLK'), quantity: 1 }] },
  {
    items: [
      { skuId: sku('TER-BTL-1L'), quantity: 3 },
      { skuId: sku('LUM-LAMP-01'), quantity: 1 },
    ],
  },
  { items: [{ skuId: sku('NIM-RUN-09'), quantity: 1 }], cancel: true },
  { items: [{ skuId: sku('LTD-KB-75'), quantity: 10 }] }, // more than in stock → rejected
  { items: [{ skuId: sku('ATL-BP-30'), quantity: 2 }] },
];

for (let attempt = 0; attempt < 20 && plans.some((p) => p.items.some((i) => !i.skuId)); attempt += 1)
  await sleep(500);

for (const plan of plans) {
  await pump();
  const order = await call('/api/orders', {
    method: 'POST',
    token,
    body: { items: plan.items, shippingAddress: address },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  console.log(`placed #${order.id.slice(0, 8)} (${order.totalAmount} ${order.currency})`);
  if (plan.cancel) {
    await call(`/api/orders/${order.id}/cancel`, {
      method: 'POST',
      token,
      body: { reason: 'Ordered the wrong size' },
    });
    console.log('  cancelled by customer');
  }
}
for (let i = 0; i < 6; i += 1) {
  await pump();
  await sleep(1000);
}
console.log('Demo orders created. Open the dashboard to watch them move.');
