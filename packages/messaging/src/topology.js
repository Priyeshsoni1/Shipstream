import { EXCHANGE, SUBSCRIPTIONS } from '@shipstream/contracts';

/** Default retry ladder: 5s → 30s → 2m, then DLQ. */
export const DEFAULT_RETRY_TIERS = Object.freeze([
  { name: '5s', ttlMs: 5000 },
  { name: '30s', ttlMs: 30000 },
  { name: '2m', ttlMs: 120000 },
]);

/** @param {string} service @param {{ name: string }[]} [tiers] */
export function queueNames(service, tiers = DEFAULT_RETRY_TIERS) {
  return {
    main: `${service}.events`,
    dlq: `${service}.dlq`,
    retry: tiers.map((t) => `${service}.retry.${t.name}`),
  };
}

/** @param {import('amqplib').Channel} channel */
export async function assertExchange(channel) {
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
}

/**
 * Declares the per-service topology:
 *   <svc>.events            bound to the routing keys the service handles
 *   <svc>.retry.<tier>      TTL queues that dead-letter back into <svc>.events
 *   <svc>.dlq               parking lot for poison / exhausted messages
 * @param {import('amqplib').Channel} channel
 * @param {{ service: string, bindings: string[], retryTiers?: { name: string, ttlMs: number }[] }} options
 */
export async function assertServiceTopology(
  channel,
  { service, bindings, retryTiers = DEFAULT_RETRY_TIERS },
) {
  const q = queueNames(service, retryTiers);
  await assertExchange(channel);
  await channel.assertQueue(q.main, { durable: true });
  for (const key of bindings) await channel.bindQueue(q.main, EXCHANGE, key);
  for (const [i, tier] of retryTiers.entries()) {
    await channel.assertQueue(q.retry[i], {
      durable: true,
      arguments: {
        'x-message-ttl': tier.ttlMs,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': q.main,
      },
    });
  }
  await channel.assertQueue(q.dlq, { durable: true });
  return q;
}

/**
 * Declares the exchange plus every subscriber's main queue and bindings (see SUBSCRIPTIONS).
 * Idempotent; called by publishers before their first publish on a channel.
 * @param {import('amqplib').Channel} channel
 */
export async function assertSubscriberQueues(channel) {
  await assertExchange(channel);
  for (const [service, keys] of Object.entries(SUBSCRIPTIONS)) {
    const main = `${service}.events`;
    await channel.assertQueue(main, { durable: true });
    for (const key of keys) await channel.bindQueue(main, EXCHANGE, key);
  }
}
