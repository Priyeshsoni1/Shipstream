import { createHmac, randomUUID } from 'node:crypto';
import client from 'prom-client';
import { EVENTS } from '@shipstream/contracts';
import { register } from '@shipstream/metrics';
import { isFinal, locationFor, nextStatus } from './plan.js';

const DUE_KEY = 'sim:due';
const stateKey = (tn) => `sim:shipment:${tn}`;

const webhooksSent = new client.Counter({
  name: 'carrier_webhooks_sent_total',
  help: 'Webhooks sent by the carrier simulator',
  labelNames: ['status', 'result'],
  registers: [register],
});

/** HTTP transport: POST the raw JSON with an HMAC signature, like a real courier would. */
export function httpWebhookTransport(url, secret) {
  return async (body) => {
    const raw = JSON.stringify(body);
    const signature = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
    const res = await fetch(typeof url === 'function' ? await url() : url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
      body: raw,
      signal: AbortSignal.timeout(5000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

/**
 * A fake third-party courier. Durable state lives in Redis (a sorted set of due shipments), so
 * the simulator survives restarts and works the same in a long-running worker or a serverless tick.
 */
export function createSimulator({ redis, config, logger, transport, rand = Math.random, now = Date.now }) {
  const jitter = () => Math.floor(config.stepMs * (0.6 + rand() * 0.8));

  async function schedule(tn, delayMs) {
    await redis.zadd(DUE_KEY, now() + delayMs, tn);
  }

  async function step(tn) {
    const state = await redis.hgetall(stateKey(tn));
    if (!state?.status || state.cancelled === '1') return 'skipped';
    const current = { status: state.status, seq: Number(state.seq), failures: Number(state.failures ?? 0) };
    const status = nextStatus(current, config, rand);
    if (!status) return 'finished';

    const occurredAt = new Date(now()).toISOString();
    const body = {
      eventId: `sim_${randomUUID()}`,
      trackingNumber: tn,
      status,
      seq: current.seq + 1,
      location: locationFor(status, rand),
      occurredAt,
      sentAt: occurredAt,
    };

    let res;
    try {
      res = await transport(body);
    } catch (err) {
      webhooksSent.inc({ status, result: 'network_error' });
      logger.warn({ tn, err: { message: err.message } }, 'Webhook delivery failed, will retry');
      await schedule(tn, config.stepMs);
      return 'retry';
    }

    if (res.status >= 500 || res.status === 429 || res.status === 404) {
      // 404: shipment-service may not have committed the shipment yet. Retry later, same journey step.
      webhooksSent.inc({ status, result: `http_${res.status}` });
      await schedule(tn, config.stepMs);
      return 'retry';
    }
    webhooksSent.inc({ status, result: res.status < 300 ? 'ok' : `http_${res.status}` });

    await redis.hset(stateKey(tn), {
      status,
      seq: String(body.seq),
      failures: String(current.failures + (status === 'FAILED_ATTEMPT' ? 1 : 0)),
    });

    // Real couriers retry webhooks; occasionally resend the same event to exercise dedupe.
    if (rand() * 100 < config.duplicatePct) {
      transport({ ...body, sentAt: new Date(now()).toISOString() })
        .then(() => webhooksSent.inc({ status, result: 'duplicate_sent' }))
        .catch(() => {});
    }

    if (isFinal(status)) {
      await redis.expire(stateKey(tn), 7 * 24 * 3600);
      return 'final';
    }
    await schedule(tn, jitter());
    return 'advanced';
  }

  return {
    handlers: {
      [EVENTS.SHIPMENT_CREATED]: async (e) => {
        const tn = e.payload.trackingNumber;
        // Idempotent intake: Redis SET NX on the event id.
        const fresh = await redis.set(`sim:seen:${e.eventId}`, '1', 'EX', 7 * 24 * 3600, 'NX');
        if (!fresh) return;
        await redis.hset(stateKey(tn), {
          status: 'CREATED',
          seq: '0',
          failures: '0',
          orderId: e.payload.orderId,
        });
        await schedule(tn, jitter());
        logger.info({ trackingNumber: tn }, 'Carrier accepted shipment');
      },
      [EVENTS.SHIPMENT_CANCELLED]: async (e) => {
        const tn = e.payload.trackingNumber;
        await redis.hset(stateKey(tn), { cancelled: '1' });
        await redis.zrem(DUE_KEY, tn);
      },
    },

    /** Processes every shipment whose next step is due. ZREM acts as the claim, so ticks can overlap. */
    async tick(limit = 25) {
      const due = await redis.zrangebyscore(DUE_KEY, '-inf', now(), 'LIMIT', 0, limit);
      const results = { advanced: 0, final: 0, retry: 0, skipped: 0, finished: 0 };
      for (const tn of due) {
        if ((await redis.zrem(DUE_KEY, tn)) !== 1) continue;
        const r = await step(tn);
        results[r] += 1;
      }
      return results;
    },

    async stats() {
      return { activeShipments: await redis.zcard(DUE_KEY) };
    },
  };
}
