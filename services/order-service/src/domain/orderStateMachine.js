import { errors } from '@shipstream/common';
import { ORDER_STATUS as S } from '@shipstream/contracts';

/** Allowed order transitions. Anything else is a 409. */
export const ORDER_TRANSITIONS = Object.freeze({
  [S.PENDING]: [S.CONFIRMED, S.CANCELLED],
  [S.CONFIRMED]: [S.SHIPPED, S.CANCELLED],
  [S.SHIPPED]: [S.DELIVERED, S.RETURNED],
  [S.DELIVERED]: [],
  [S.CANCELLED]: [],
  [S.RETURNED]: [],
});

export const CANCELLABLE = Object.freeze([S.PENDING, S.CONFIRMED]);

export function canTransition(from, to) {
  return (ORDER_TRANSITIONS[from] ?? []).includes(to);
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw errors.conflict('ORDER_INVALID_TRANSITION', `Order cannot move from ${from} to ${to}`, {
      from,
      to,
      allowed: ORDER_TRANSITIONS[from] ?? [],
    });
  }
}

export const isTerminal = (status) => (ORDER_TRANSITIONS[status] ?? []).length === 0;
