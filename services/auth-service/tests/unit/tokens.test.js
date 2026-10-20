import {
  generateRefreshToken,
  hashRefreshToken,
  refreshExpiry,
  ttlToSeconds,
} from '../../src/services/tokens.js';
import { registerSchema } from '../../src/validators/authSchemas.js';

describe('token helpers', () => {
  test('refresh tokens are long, random and stored only as a hash', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(64);
    expect(hashRefreshToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(a)).not.toContain(a);
  });

  test('ttl parsing', () => {
    expect(ttlToSeconds('15m')).toBe(900);
    expect(ttlToSeconds('1h')).toBe(3600);
    expect(ttlToSeconds('30')).toBe(30);
    expect(ttlToSeconds('7d')).toBe(604800);
    expect(() => ttlToSeconds('soon')).toThrow();
  });

  test('refresh expiry', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(refreshExpiry(7, now).toISOString()).toBe('2026-01-08T00:00:00.000Z');
  });
});

describe('registration validation', () => {
  test('normalises email and rejects weak passwords and admin self-signup', () => {
    expect(registerSchema.parse({ email: ' A@B.CO ', password: 'abcdef12', name: 'A' }).email).toBe('a@b.co');
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'short1', name: 'A' }).success).toBe(false);
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'abcdefgh', name: 'A' }).success).toBe(
      false,
    );
    expect(
      registerSchema.safeParse({ email: 'a@b.co', password: 'abcdef12', name: 'A', role: 'ADMIN' }).success,
    ).toBe(false);
  });
});
