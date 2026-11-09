import { isFinal, locationFor, nextStatus } from '../../src/plan.js';

const odds = { failedAttemptPct: 50, rtoPct: 50 };
const always = (v) => () => v;

describe('carrier journey', () => {
  test('happy path', () => {
    let state = { status: 'CREATED', failures: 0 };
    const seen = [];
    while (!isFinal(state.status)) {
      state = { status: nextStatus(state, odds, always(0.99)), failures: 0 };
      seen.push(state.status);
    }
    expect(seen).toEqual(['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  });

  test('failed attempt can retry or go back to origin', () => {
    expect(nextStatus({ status: 'OUT_FOR_DELIVERY', failures: 0 }, odds, always(0.1))).toBe('FAILED_ATTEMPT');
    expect(nextStatus({ status: 'FAILED_ATTEMPT', failures: 1 }, odds, always(0.9))).toBe('OUT_FOR_DELIVERY');
    expect(nextStatus({ status: 'FAILED_ATTEMPT', failures: 1 }, odds, always(0.1))).toBe('RTO');
    expect(nextStatus({ status: 'FAILED_ATTEMPT', failures: 3 }, odds, always(0.99))).toBe('RTO');
  });

  test('terminal states have no next step and every step has a location', () => {
    expect(nextStatus({ status: 'DELIVERED', failures: 0 }, odds)).toBeNull();
    for (const s of ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED_ATTEMPT', 'DELIVERED', 'RTO']) {
      expect(locationFor(s, always(0))).toEqual(expect.any(String));
    }
  });
});
