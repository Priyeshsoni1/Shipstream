import { createKnex, createLogger } from '@shipstream/common';
import { buildEvent, EVENTS, EXCHANGE } from '@shipstream/contracts';
import {
  addToOutbox,
  createEventConsumer,
  createOutboxRelay,
  createOutboxTable,
  createProcessedEventsTable,
  handleOnce,
  NonRetryableError,
  peekDlq,
  RabbitConnection,
  replayDlq,
} from '../../src/index.js';
import { eventually, startInfra, uniqueName } from '../../../../test-support/infra.js';

const logger = createLogger({ service: 'test', level: 'silent' });
const released = (orderId) =>
  buildEvent({
    eventType: EVENTS.INVENTORY_RELEASED,
    producer: 'test',
    payload: { orderId, reservationId: '00000000-0000-4000-8000-000000000001', reason: 'test' },
  });

let infra;
let knex;
let schema;
const connections = [];
const conn = () => {
  const c = new RabbitConnection({ url: infra.amqpUrl, name: 'test', logger, autoReconnect: false });
  connections.push(c);
  return c;
};

beforeAll(async () => {
  infra = await startInfra();
  schema = uniqueName('msg');
  knex = createKnex({ databaseUrl: infra.pgUrl, schema, poolMax: 10 });
  await knex.raw('CREATE SCHEMA ??', [schema]);
  await createOutboxTable(knex);
  await createProcessedEventsTable(knex);
  await knex.schema.createTable('effects', (t) => t.string('event_id'));
});

afterAll(async () => {
  for (const c of connections) await c.close();
  await knex.raw('DROP SCHEMA ?? CASCADE', [schema]);
  await knex.destroy();
});

describe('outbox relay', () => {
  test('two concurrent relays publish every row exactly once', async () => {
    const tap = conn();
    const ch = await tap.getChannel();
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
    const { queue } = await ch.assertQueue('', { exclusive: true });
    await ch.bindQueue(queue, EXCHANGE, EVENTS.INVENTORY_RELEASED);
    const received = [];
    await ch.consume(queue, (m) => received.push(JSON.parse(m.content.toString()).eventId), { noAck: true });

    const N = 300;
    const ids = [];
    await knex.transaction(async (trx) => {
      for (let i = 0; i < N; i += 1) {
        const e = released(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
        ids.push(e.eventId);
        await addToOutbox(trx, e, { aggregateType: 'order', aggregateId: e.payload.orderId });
      }
    });

    const relayA = createOutboxRelay({ knex, connection: conn(), service: 'test-a', logger, batchSize: 25 });
    const relayB = createOutboxRelay({ knex, connection: conn(), service: 'test-b', logger, batchSize: 25 });
    const drain = async (relay) => {
      while ((await relay.relayBatch()) > 0);
    };
    await Promise.all([drain(relayA), drain(relayB), drain(relayA), drain(relayB)]);

    await eventually(() => expect(received.length).toBe(N));
    expect(new Set(received).size).toBe(N);
    expect(new Set(received)).toEqual(new Set(ids));
    const stats = await relayA.stats();
    expect(stats.pending).toBe(0);
    expect(stats.published).toBe(N);
  });

  test('rows written in a rolled-back transaction are never published', async () => {
    const before = (await knex('outbox').count({ c: '*' }))[0].c;
    await expect(
      knex.transaction(async (trx) => {
        const e = released('00000000-0000-4000-8000-00000000abcd');
        await addToOutbox(trx, e, { aggregateType: 'order', aggregateId: e.payload.orderId });
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    expect((await knex('outbox').count({ c: '*' }))[0].c).toBe(before);
  });
});

describe('consumer retries, DLQ and replay', () => {
  const tiers = [
    { name: 'a', ttlMs: 150 },
    { name: 'b', ttlMs: 150 },
    { name: 'c', ttlMs: 150 },
  ];

  async function publishTo(connection, routingKey, body) {
    const ch = await connection.getChannel();
    await new Promise((resolve, reject) =>
      ch.publish(
        EXCHANGE,
        routingKey,
        Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
        { type: routingKey },
        (e) => (e ? reject(e) : resolve()),
      ),
    );
  }

  test('failing handler is retried 3 times then parked in the DLQ; replay moves it back', async () => {
    const service = uniqueName('svc');
    const connection = conn();
    let calls = 0;
    let fail = true;
    const consumer = createEventConsumer({
      service,
      connection,
      logger,
      retryTiers: tiers,
      handlers: {
        [EVENTS.INVENTORY_RELEASED]: async () => {
          calls += 1;
          if (fail) throw new Error('downstream unavailable');
        },
      },
    });
    await consumer.start();
    await publishTo(connection, EVENTS.INVENTORY_RELEASED, released('00000000-0000-4000-8000-000000000042'));

    const dlq = await eventually(async () => {
      const peek = await peekDlq(connection, service, 5);
      expect(peek.count).toBe(1);
      return peek;
    });
    expect(calls).toBe(4); // 1 attempt + 3 retries
    expect(dlq.messages[0].retryCount).toBe(3);
    expect(dlq.messages[0].reason).toMatch(/retries exhausted/);

    fail = false;
    expect(await replayDlq(connection, service)).toEqual({ replayed: 1 });
    await eventually(() => expect(calls).toBe(5));
    await consumer.stop();
  });

  test('invalid payloads and NonRetryableError go straight to the DLQ', async () => {
    const service = uniqueName('svc');
    const connection = conn();
    let calls = 0;
    const consumer = createEventConsumer({
      service,
      connection,
      logger,
      retryTiers: tiers,
      handlers: {
        [EVENTS.INVENTORY_RELEASED]: async () => {
          calls += 1;
          throw new NonRetryableError('business rule says no');
        },
      },
    });
    await consumer.start();
    await publishTo(connection, EVENTS.INVENTORY_RELEASED, '{not json');
    await publishTo(connection, EVENTS.INVENTORY_RELEASED, {
      ...released('00000000-0000-4000-8000-000000000043'),
      payload: { bad: true },
    });
    await publishTo(connection, EVENTS.INVENTORY_RELEASED, released('00000000-0000-4000-8000-000000000044'));

    const dlq = await eventually(async () => {
      const peek = await peekDlq(connection, service, 10);
      expect(peek.count).toBe(3);
      return peek;
    });
    expect(calls).toBe(1);
    expect(dlq.messages.every((m) => m.retryCount === 0)).toBe(true);
    await consumer.stop();
  });

  test('serverless pullBatch processes with the same semantics', async () => {
    const service = uniqueName('svc');
    const connection = conn();
    const seen = [];
    const consumer = createEventConsumer({
      service,
      connection,
      logger,
      retryTiers: tiers,
      handlers: { [EVENTS.INVENTORY_RELEASED]: async (e) => seen.push(e.eventId) },
    });
    await consumer.ensureTopology();
    for (let i = 0; i < 5; i += 1)
      await publishTo(
        connection,
        EVENTS.INVENTORY_RELEASED,
        released(`00000000-0000-4000-8000-00000000010${i}`),
      );
    const counts = await eventually(async () => {
      const r = await consumer.pullBatch(10);
      expect(r.success).toBeGreaterThan(0);
      return r;
    });
    const rest = await consumer.pullBatch(10);
    expect(counts.success + rest.success).toBe(5);
  });
});

describe('idempotent consumer', () => {
  test('the same event delivered twice has exactly one effect', async () => {
    const e = released('00000000-0000-4000-8000-000000000077');
    const effect = (trx) => trx('effects').insert({ event_id: e.eventId });
    const results = await Promise.all(
      [handleOnce(knex, e, effect), handleOnce(knex, e, effect), handleOnce(knex, e, effect)].map((p) =>
        p.catch((err) => err),
      ),
    );
    const duplicates = results.filter((r) => r.duplicate === true).length;
    const errorsThrown = results.filter((r) => r instanceof Error).length;
    expect(duplicates + errorsThrown).toBe(2);
    expect((await knex('effects').where({ event_id: e.eventId }).count({ c: '*' }))[0].c).toBe(1);
    expect((await handleOnce(knex, e, effect)).duplicate).toBe(true);
  });

  test('a failing handler rolls back the processed marker so a retry can succeed', async () => {
    const e = released('00000000-0000-4000-8000-000000000078');
    await expect(
      handleOnce(knex, e, async (trx) => {
        await trx('effects').insert({ event_id: e.eventId });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(
      (await handleOnce(knex, e, (trx) => trx('effects').insert({ event_id: e.eventId }))).duplicate,
    ).toBe(false);
    expect((await knex('effects').where({ event_id: e.eventId }).count({ c: '*' }))[0].c).toBe(1);
  });
});
