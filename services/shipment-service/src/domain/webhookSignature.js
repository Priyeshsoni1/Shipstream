import { createHmac, timingSafeEqual } from 'node:crypto';

/** `sha256=<hex HMAC of the raw body>` */
export function signPayload(rawBody, secret) {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

/**
 * Constant-time signature check over the exact bytes received.
 * @param {Buffer | string} rawBody
 * @param {string | undefined} header
 * @param {string} secret
 */
export function verifySignature(rawBody, header, secret) {
  if (!header || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(signPayload(rawBody, secret));
  const received = Buffer.from(header);
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

/** Replay protection: the signed `sentAt` must be within the window (and not from the future). */
export function isFresh(sentAt, maxAgeSeconds, now = Date.now()) {
  const ts = Date.parse(sentAt);
  if (Number.isNaN(ts)) return false;
  const age = (now - ts) / 1000;
  return age <= maxAgeSeconds && age >= -60;
}
