import { resolveCarrierUpdate, canTransition } from '../../src/domain/shipmentStateMachine.js';
import { isFresh, signPayload, verifySignature } from '../../src/domain/webhookSignature.js';
import { generateTrackingNumber, TRACKING_NUMBER_RE } from '../../src/domain/trackingNumber.js';

describe('shipment state machine', () => {
  test('happy path and failed-attempt loop', () => {
    expect(canTransition('CREATED', 'PICKED_UP')).toBe(true);
    expect(canTransition('OUT_FOR_DELIVERY', 'FAILED_ATTEMPT')).toBe(true);
    expect(canTransition('FAILED_ATTEMPT', 'OUT_FOR_DELIVERY')).toBe(true);
    expect(canTransition('FAILED_ATTEMPT', 'RTO')).toBe(true);
    expect(canTransition('PICKED_UP', 'CANCELLED')).toBe(false);
  });

  test.each([
    [
      { currentStatus: 'IN_TRANSIT', lastSeq: 2 },
      { status: 'PICKED_UP', seq: 1 },
      'ignore',
      'STALE_SEQUENCE',
    ],
    [
      { currentStatus: 'IN_TRANSIT', lastSeq: 2 },
      { status: 'IN_TRANSIT', seq: 2 },
      'ignore',
      'STALE_SEQUENCE',
    ],
    [{ currentStatus: 'DELIVERED', lastSeq: 4 }, { status: 'RTO', seq: 9 }, 'ignore', 'SHIPMENT_TERMINAL'],
    [
      { currentStatus: 'CANCELLED', lastSeq: 1 },
      { status: 'PICKED_UP', seq: 2 },
      'ignore',
      'SHIPMENT_TERMINAL',
    ],
    [{ currentStatus: 'PICKED_UP', lastSeq: 1 }, { status: 'IN_TRANSIT', seq: 2 }, 'apply', 'TRANSITION'],
    [{ currentStatus: 'CREATED', lastSeq: 0 }, { status: 'IN_TRANSIT', seq: 2 }, 'apply', 'FORWARD_JUMP'],
    [
      { currentStatus: 'OUT_FOR_DELIVERY', lastSeq: 3 },
      { status: 'IN_TRANSIT', seq: 5 },
      'ignore',
      'INVALID_TRANSITION',
    ],
    [
      { currentStatus: 'FAILED_ATTEMPT', lastSeq: 4 },
      { status: 'OUT_FOR_DELIVERY', seq: 5 },
      'apply',
      'TRANSITION',
    ],
  ])('%o + %o → %s (%s)', (current, update, action, reason) => {
    expect(resolveCarrierUpdate(current, update)).toEqual({ action, reason });
  });
});

describe('webhook signature', () => {
  const secret = 'shhh-very-secret';
  const body = Buffer.from('{"a":1}');

  test('accepts the right signature, rejects tampering', () => {
    const sig = signPayload(body, secret);
    expect(verifySignature(body, sig, secret)).toBe(true);
    expect(verifySignature(Buffer.from('{"a":2}'), sig, secret)).toBe(false);
    expect(verifySignature(body, sig, 'other-secret')).toBe(false);
    expect(verifySignature(body, 'sha256=abc', secret)).toBe(false);
    expect(verifySignature(body, undefined, secret)).toBe(false);
    expect(verifySignature(body, sig.replace('sha256=', 'md5='), secret)).toBe(false);
  });

  test('replay window', () => {
    const now = Date.parse('2026-11-01T10:00:00Z');
    expect(isFresh('2026-11-01T09:56:00Z', 300, now)).toBe(true);
    expect(isFresh('2026-11-01T09:54:00Z', 300, now)).toBe(false);
    expect(isFresh('2026-11-01T10:05:00Z', 300, now)).toBe(false);
    expect(isFresh('not a date', 300, now)).toBe(false);
  });
});

describe('tracking numbers', () => {
  test('format and uniqueness', () => {
    const set = new Set(Array.from({ length: 2000 }, generateTrackingNumber));
    expect(set.size).toBe(2000);
    for (const tn of set) expect(tn).toMatch(TRACKING_NUMBER_RE);
  });
});
