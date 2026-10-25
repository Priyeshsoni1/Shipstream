import { EXCHANGE } from '@shipstream/contracts';

/**
 * Publishes an envelope to the topic exchange and resolves only when the broker confirms it.
 * @param {import('amqplib').ConfirmChannel} channel
 * @param {{ eventId: string, eventType: string, correlationId: string }} envelope
 * @param {Record<string, unknown>} [headers]
 */
export function publishEvent(channel, envelope, headers = {}) {
  const content = Buffer.from(JSON.stringify(envelope));
  return new Promise((resolve, reject) => {
    channel.publish(
      EXCHANGE,
      envelope.eventType,
      content,
      {
        persistent: true,
        contentType: 'application/json',
        messageId: envelope.eventId,
        type: envelope.eventType,
        timestamp: Math.floor(Date.now() / 1000),
        headers: { ...headers, 'x-correlation-id': envelope.correlationId },
      },
      (err) => (err ? reject(err) : resolve()),
    );
  });
}

/**
 * Sends directly to a queue via the default exchange, with confirm.
 * @param {import('amqplib').ConfirmChannel} channel
 * @param {string} queue
 * @param {Buffer} content
 * @param {import('amqplib').Options.Publish} options
 */
export function sendToQueueConfirmed(channel, queue, content, options) {
  return new Promise((resolve, reject) => {
    channel.sendToQueue(queue, content, { persistent: true, ...options }, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}
