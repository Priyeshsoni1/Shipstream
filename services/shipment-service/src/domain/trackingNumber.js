import { randomInt } from 'node:crypto';

// Crockford base32 without ambiguous characters (I, L, O, U).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** e.g. SS7K2M9QX4LP — 10 random chars ≈ 50 bits, plus a unique constraint as the final guard. */
export function generateTrackingNumber() {
  let out = 'SS';
  for (let i = 0; i < 10; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export const TRACKING_NUMBER_RE = /^SS[0-9A-HJKMNP-TV-Z]{10}$/;
