import { randomUUID } from 'node:crypto';
import { createLogger } from '@shipstream/common';
import { createRedis } from '@shipstream/cache';
import { createSimulator } from '../../src/simulator.js';
import { startInfra } from '../../../../test-support/infra.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let redis;
let clock;

beforeAll(async () => {
  const infra = await startInfra();
  redis = createRedis(infra.redisUrl);
  await redis.del('sim:due');
});
afterAll(() => redis.quit());

function sim({ transport, rand = () => 0.99, failedAttemptPct = 0 }) {
  clock = Date.now();
  return createSimulator({
    redis,
    logger,
    transport,
    rand,
    now: () => clock,
    config: { stepMs: 1000, failedAttemptPct, rtoPct: 100, duplicatePct: 0 },
  });
}

const created = (tn) => ({ eventId: randomUUID(), payload: { trackingNumber: tn, orderId: randomUUID() } });

describe('carrier simulator', () => {
  test('walks a shipment to DELIVERED with increasing sequence numbers', async () => {
    const calls = [];
    const s = sim({ transport: async (body) => (calls.push(body), { status: 200 }) });
    const tn = `SS${randomUUID().slice(0, 10).toUpperCase()}`;
    const evt = created(tn);
    await s.handlers['shipment.created'](evt);
    await s.handlers['shipment.created'](evt); // duplicate intake ignored

    for (let i = 0; i < 6; i += 1) {
      clock += 5000;
      await s.tick();
    }
    const mine = calls.filter((c) => c.trackingNumber === tn);
    expect(mine.map((c) => c.status)).toEqual(['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect(mine.map((c) => c.seq)).toEqual([1, 2, 3, 4]);
  });

  test('failed attempt then return to origin; transient errors are retried without advancing', async () => {
    const calls = [];
    let failOnce = true;
    const s = sim({
      failedAttemptPct: 100,
      transport: async (body) => {
        if (failOnce) {
          failOnce = false;
          return { status: 503 };
        }
        calls.push(body);
        return { status: 200 };
      },
    });
    const tn = `SS${randomUUID().slice(0, 10).toUpperCase()}`;
    await s.handlers['shipment.created'](created(tn));
    for (let i = 0; i < 8; i += 1) {
      clock += 5000;
      await s.tick();
    }
    const mine = calls.filter((c) => c.trackingNumber === tn).map((c) => c.status);
    expect(mine).toEqual(['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED_ATTEMPT', 'RTO']);
  });

  test('cancelled shipments stop moving', async () => {
    const calls = [];
    const s = sim({ transport: async (body) => (calls.push(body), { status: 200 }) });
    const tn = `SS${randomUUID().slice(0, 10).toUpperCase()}`;
    await s.handlers['shipment.created'](created(tn));
    await s.handlers['shipment.cancelled']({ eventId: randomUUID(), payload: { trackingNumber: tn } });
    clock += 5000;
    await s.tick();
    expect(calls.filter((c) => c.trackingNumber === tn)).toHaveLength(0);
  });
});
