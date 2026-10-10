import pino from 'pino';
import { getContext } from './context.js';

/**
 * Creates a JSON logger. Every line includes `service` plus correlationId / eventId / userId
 * taken from the async context, so logs can be joined across HTTP → event → consumer hops.
 * @param {{ service: string, level?: string }} options
 */
export function createLogger({ service, level = 'info' }) {
  return pino({
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const { correlationId, eventId, userId } = getContext();
      const extra = {};
      if (correlationId) extra.correlationId = correlationId;
      if (eventId) extra.eventId = eventId;
      if (userId) extra.userId = userId;
      return extra;
    },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'password', '*.password', 'refreshToken'],
      censor: '[redacted]',
    },
  });
}
