import { AppError } from '@shipstream/common';
import {
  assertTransition,
  canTransition,
  isTerminal,
  ORDER_TRANSITIONS,
} from '../../src/domain/orderStateMachine.js';

describe('order state machine', () => {
  test.each([
    ['PENDING', 'CONFIRMED'],
    ['PENDING', 'CANCELLED'],
    ['CONFIRMED', 'SHIPPED'],
    ['CONFIRMED', 'CANCELLED'],
    ['SHIPPED', 'DELIVERED'],
    ['SHIPPED', 'RETURNED'],
  ])('%s → %s is allowed', (from, to) => expect(canTransition(from, to)).toBe(true));

  test.each([
    ['PENDING', 'SHIPPED'],
    ['SHIPPED', 'CANCELLED'],
    ['DELIVERED', 'RETURNED'],
    ['CANCELLED', 'CONFIRMED'],
    ['RETURNED', 'DELIVERED'],
  ])('%s → %s is rejected with 409', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    try {
      assertTransition(from, to);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect(err.status).toBe(409);
      expect(err.code).toBe('ORDER_INVALID_TRANSITION');
    }
  });

  test('terminal states', () => {
    expect(['DELIVERED', 'CANCELLED', 'RETURNED'].every(isTerminal)).toBe(true);
    expect(Object.keys(ORDER_TRANSITIONS).filter((s) => !isTerminal(s))).toEqual([
      'PENDING',
      'CONFIRMED',
      'SHIPPED',
    ]);
  });
});
