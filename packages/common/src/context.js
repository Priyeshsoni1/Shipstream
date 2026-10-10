import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request / message scoped context. Carries correlationId, eventId and userId so that
 * every log line written while handling a request or message is automatically tagged.
 * @typedef {{ correlationId?: string, eventId?: string, userId?: string }} RequestContext
 */
const storage = new AsyncLocalStorage();

/**
 * @template T
 * @param {RequestContext} ctx
 * @param {() => T} fn
 * @returns {T}
 */
export function runWithContext(ctx, fn) {
  return storage.run({ ...ctx }, fn);
}

/** @returns {RequestContext} */
export function getContext() {
  return storage.getStore() ?? {};
}

export function getCorrelationId() {
  return getContext().correlationId;
}

/**
 * @param {keyof RequestContext} key
 * @param {string} value
 */
export function setContextValue(key, value) {
  const store = storage.getStore();
  if (store) store[key] = value;
}
