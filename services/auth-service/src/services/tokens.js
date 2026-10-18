import { randomBytes } from 'node:crypto';
import { sha256 } from '@shipstream/common';

/** Opaque refresh token (384 bits). Only its SHA-256 is stored. */
export function generateRefreshToken() {
  return randomBytes(48).toString('base64url');
}

export const hashRefreshToken = (token) => sha256(token);

export function refreshExpiry(days, now = new Date()) {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Converts "15m" / "1h" / "900" / "30s" / "7d" into seconds. */
export function ttlToSeconds(ttl) {
  if (typeof ttl === 'number') return ttl;
  const match = /^(\d+)\s*([smhd]?)$/.exec(String(ttl).trim());
  if (!match) throw new Error(`Unsupported TTL format: ${ttl}`);
  const n = Number(match[1]);
  const unit = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return n * unit;
}
