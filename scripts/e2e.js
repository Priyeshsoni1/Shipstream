// End-to-end saga test against a running stack.
//   docker compose up -d && npm run test:e2e                 (via Nginx on :8080)
//   E2E_BASE_URL=https://your-app.vercel.app npm run test:e2e  (Vercel)
//   E2E_DIRECT=1 npm run test:e2e                             (services on their own ports, npm run dev)
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const BASE = (process.env.E2E_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const DIRECT = process.env.E2E_DIRECT === '1';
const PORTS = { auth: 3001, orders: 3002, inventory: 3003, shipments: 3004, notifications: 3005 };
const TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS ?? 180000);
const SERVERLESS = process.env.E2E_PUMP === '1' || BASE.includes('vercel.app');

const url = (svc, path) => (DIRECT ? `http://localhost:${PORTS[svc]}${path}` : `${BASE}/api/${svc}${path}`);

async function call(svc, method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(url(svc, path), {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json, headers: res.headers };
}

const step = (msg) => console.log(`\x1b[36m▸\x1b[0m ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pump() {
  if (SERVERLESS) await fetch(`${BASE}/api/system/pump`, { method: 'POST' }).catch(() => {});
}

async function waitFor(label, fn, predicate) {
  const deadline = Date.now() + TIMEOUT_MS;
  let last;
  while (Date.now() < deadline) {
    await pump();
    last = await fn();
    if (predicate(last)) return last;
    await sleep(SERVERLESS ? 1500 : 700);
  }
  throw new Error(
    `Timed out waiting for ${label}. Last: ${JSON.stringify(last?.body ?? last).slice(0, 400)}`,
  );
}

const address = {
  name: 'E2E Tester',
  line1: '42 Marine Drive',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400002',
  phone: '9876543210',
};

async function main() {
  const started = Date.now();
  const suffix = randomUUID().slice(0, 8);

  step('Register merchant + customer');
  const merchant = await call('auth', 'POST', '/register', {
    body: {
      email: `merchant-${suffix}@e2e.test`,
      password: 'Passw0rd!',
      name: 'E2E Merchant',
      role: 'MERCHANT',
    },
  });
  assert.equal(merchant.status, 201, JSON.stringify(merchant.body));
  const customer = await call('auth', 'POST', '/register', {
    body: { email: `customer-${suffix}@e2e.test`, password: 'Passw0rd!', name: 'E2E Customer' },
  });
  assert.equal(customer.status, 201);
  const mToken = merchant.body.accessToken;
  const cToken = customer.body.accessToken;

  step('Refresh token rotation');
  const refreshed = await call('auth', 'POST', '/refresh', {
    body: { refreshToken: customer.body.refreshToken },
  });
  assert.equal(refreshed.status, 200);
  const reused = await call('auth', 'POST', '/refresh', {
    body: { refreshToken: customer.body.refreshToken },
  });
  assert.equal(reused.status, 401);
  assert.equal(reused.body.error.code, 'AUTH_REFRESH_REUSED');

  step('Merchant creates product + SKU, admin-free stock setup');
  const product = await call('inventory', 'POST', '/products', {
    token: mToken,
    body: { name: `E2E Widget ${suffix}`, price: '499.00', skus: [{ code: `E2E-${suffix.toUpperCase()}` }] },
  });
  assert.equal(product.status, 201, JSON.stringify(product.body));
  const skuId = product.body.skus[0].id;

  const admin = await call('auth', 'POST', '/login', {
    body: { email: 'admin@shipstream.dev', password: 'Admin@12345' },
  });
  assert.equal(admin.status, 200, 'demo admin must be seeded');
  const aToken = admin.body.accessToken;
  const warehouses = await call('inventory', 'GET', '/warehouses', { token: mToken });
  const warehouseId = warehouses.body.data[0].id;
  const stock = await call('inventory', 'PUT', `/stock/${skuId}/${warehouseId}`, {
    token: mToken,
    body: { available: 5 },
  });
  assert.equal(stock.status, 200, JSON.stringify(stock.body));

  step('Wait for order-service to learn the SKU (inventory.sku_upserted)');
  const idemKey = randomUUID();
  const orderBody = { items: [{ skuId, quantity: 2 }], shippingAddress: address };
  const placed = await waitFor(
    'SKU in order catalog',
    async () => {
      const r = await call('orders', 'POST', '/', {
        token: cToken,
        body: orderBody,
        headers: { 'Idempotency-Key': randomUUID() },
      });
      return r;
    },
    (r) => r.status !== 422,
  );
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  // cancel the probe order so it doesn't hold stock
  await call('orders', 'POST', `/${placed.body.id}/cancel`, {
    token: cToken,
    body: { reason: 'probe order' },
  });

  step('Idempotency-Key: same key twice → same order; different body → 422');
  const first = await call('orders', 'POST', '/', {
    token: cToken,
    body: orderBody,
    headers: { 'Idempotency-Key': idemKey },
  });
  assert.equal(first.status, 201);
  const replay = await call('orders', 'POST', '/', {
    token: cToken,
    body: orderBody,
    headers: { 'Idempotency-Key': idemKey },
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.body.id, first.body.id);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  const mismatch = await call('orders', 'POST', '/', {
    token: cToken,
    body: { ...orderBody, items: [{ skuId, quantity: 1 }] },
    headers: { 'Idempotency-Key': idemKey },
  });
  assert.equal(mismatch.status, 422);
  const orderId = first.body.id;

  step('Saga: PENDING → CONFIRMED (inventory reserved)');
  await waitFor(
    'order CONFIRMED',
    () => call('orders', 'GET', `/${orderId}`, { token: cToken }),
    (r) => ['CONFIRMED', 'SHIPPED', 'DELIVERED', 'RETURNED'].includes(r.body?.status),
  );
  const reservation = await call('inventory', 'GET', `/reservations/${orderId}`, { token: mToken });
  assert.equal(reservation.status, 200);

  step('Shipment created with tracking number');
  const shipment = await waitFor(
    'shipment',
    () => call('shipments', 'GET', `/?orderId=${orderId}`, { token: cToken }),
    (r) => r.body?.data?.length === 1,
  );
  const tn = shipment.body.data[0].trackingNumber;
  console.log(`   tracking number ${tn}`);

  step('Public tracking endpoint (cache MISS then HIT)');
  const t1 = await call('shipments', 'GET', `/track/${tn}`);
  const t2 = await call('shipments', 'GET', `/track/${tn}`);
  assert.equal(t1.status, 200);
  assert.ok(['MISS', 'HIT'].includes(t2.headers.get('x-cache')), 'x-cache header present');

  step('Carrier simulator delivers (or returns) the parcel → order DELIVERED / RETURNED');
  const final = await waitFor(
    'order final state',
    () => call('orders', 'GET', `/${orderId}`, { token: cToken }),
    (r) => ['DELIVERED', 'RETURNED'].includes(r.body?.status),
  );
  console.log(
    `   final status ${final.body.status}; history: ${final.body.statusHistory.map((h) => h.to).join(' → ')}`,
  );

  step('Webhook security: bad signature → 401');
  const forged = await call('shipments', 'POST', '/webhooks/carrier', {
    headers: { 'X-Signature': 'sha256=deadbeef' },
    body: {
      eventId: 'forged-123456',
      trackingNumber: tn,
      status: 'DELIVERED',
      seq: 99,
      occurredAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
    },
  });
  assert.equal(forged.status, 401);

  step('Rejection path: order more than available → CANCELLED');
  const greedy = await call('orders', 'POST', '/', {
    token: cToken,
    body: { items: [{ skuId, quantity: 50 }], shippingAddress: address },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(greedy.status, 201);
  const rejected = await waitFor(
    'order CANCELLED',
    () => call('orders', 'GET', `/${greedy.body.id}`, { token: cToken }),
    (r) => r.body?.status === 'CANCELLED',
  );
  assert.match(rejected.body.cancelReason, /Insufficient stock/);

  step('Notifications recorded for the customer');
  const notes = await waitFor(
    'notifications',
    () => call('notifications', 'GET', '/', { token: cToken }),
    (r) => (r.body?.data?.length ?? 0) >= 3,
  );
  console.log(
    `   ${notes.body.data.length} notifications (${[...new Set(notes.body.data.map((n) => n.template))].join(', ')})`,
  );

  step('RBAC: customer cannot read admin DLQ; admin can');
  assert.equal((await call('orders', 'GET', '/admin/dlq', { token: cToken })).status, 403);
  assert.equal((await call('orders', 'GET', '/admin/dlq', { token: aToken })).status, 200);
  const outbox = await call('orders', 'GET', '/admin/outbox/stats', { token: aToken });
  assert.equal(outbox.status, 200);

  console.log(`\x1b[32m✔ E2E passed in ${((Date.now() - started) / 1000).toFixed(1)}s\x1b[0m`);
}

main().catch((err) => {
  console.error(`\x1b[31m✘ E2E failed:\x1b[0m ${err.message}`);
  process.exit(1);
});
