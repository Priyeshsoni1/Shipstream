import { randomUUID } from 'node:crypto';
import { envelopeSchema, payloadSchemas } from './schemas.js';

export * from './events.js';
export { envelopeSchema, payloadSchemas, addressSchema } from './schemas.js';

/** Thrown when a message does not match its contract. Always non-retryable. */
export class ContractError extends Error {
  constructor(message, issues = []) {
    super(message);
    this.name = 'ContractError';
    this.nonRetryable = true;
    this.issues = issues;
  }
}

function formatIssues(error) {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/**
 * Validates a payload against the schema for its event type.
 * @param {string} eventType
 * @param {unknown} payload
 */
export function validatePayload(eventType, payload) {
  const schema = payloadSchemas[eventType];
  if (!schema) throw new ContractError(`Unknown event type "${eventType}"`);
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new ContractError(
      `Invalid ${eventType} payload: ${formatIssues(result.error)}`,
      result.error.issues,
    );
  }
  return result.data;
}

/**
 * Builds a validated event envelope.
 * @param {{ eventType: string, payload: object, producer: string, correlationId?: string, eventVersion?: number }} input
 */
export function buildEvent({ eventType, payload, producer, correlationId, eventVersion = 1 }) {
  return {
    eventId: randomUUID(),
    eventType,
    eventVersion,
    occurredAt: new Date().toISOString(),
    correlationId: correlationId ?? randomUUID(),
    producer,
    payload: validatePayload(eventType, payload),
  };
}

/** Parses + validates an incoming envelope (envelope shape and payload). */
export function parseEvent(raw) {
  const result = envelopeSchema.safeParse(raw);
  if (!result.success) throw new ContractError(`Invalid event envelope: ${formatIssues(result.error)}`);
  const envelope = result.data;
  return { ...envelope, payload: validatePayload(envelope.eventType, envelope.payload) };
}
export { DEMO_IDS, DEMO_EMAILS } from './demo.js';
export { SUBSCRIPTIONS } from './subscriptions.js';
