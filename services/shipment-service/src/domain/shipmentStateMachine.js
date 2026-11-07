import { SHIPMENT_STATUS as S } from '@shipstream/contracts';

export const SHIPMENT_TRANSITIONS = Object.freeze({
  [S.CREATED]: [S.PICKED_UP, S.CANCELLED],
  [S.PICKED_UP]: [S.IN_TRANSIT],
  [S.IN_TRANSIT]: [S.OUT_FOR_DELIVERY],
  [S.OUT_FOR_DELIVERY]: [S.DELIVERED, S.FAILED_ATTEMPT],
  [S.FAILED_ATTEMPT]: [S.OUT_FOR_DELIVERY, S.RTO],
  [S.DELIVERED]: [],
  [S.RTO]: [],
  [S.CANCELLED]: [],
});

/** Progress rank along the delivery journey, used to accept forward jumps when a webhook is lost. */
const RANK = {
  CREATED: 0,
  PICKED_UP: 1,
  IN_TRANSIT: 2,
  OUT_FOR_DELIVERY: 3,
  FAILED_ATTEMPT: 4,
  DELIVERED: 6,
  RTO: 6,
};

export const canTransition = (from, to) => (SHIPMENT_TRANSITIONS[from] ?? []).includes(to);
export const isTerminal = (status) => (SHIPMENT_TRANSITIONS[status] ?? []).length === 0;

/**
 * Decides what to do with a carrier update.
 *  - seq <= last applied seq           → ignore (duplicate / out-of-order, already superseded)
 *  - shipment already terminal         → ignore
 *  - legal transition                  → apply
 *  - forward jump on the journey       → apply (an intermediate webhook was lost or delayed;
 *                                        it will be ignored when it arrives thanks to seq)
 *  - anything else                     → ignore as invalid
 * @returns {{ action: 'apply' | 'ignore', reason: string }}
 */
export function resolveCarrierUpdate({ currentStatus, lastSeq }, { status, seq }) {
  if (seq <= lastSeq) return { action: 'ignore', reason: 'STALE_SEQUENCE' };
  if (isTerminal(currentStatus)) return { action: 'ignore', reason: 'SHIPMENT_TERMINAL' };
  if (status === currentStatus) return { action: 'ignore', reason: 'NO_CHANGE' };
  if (canTransition(currentStatus, status)) return { action: 'apply', reason: 'TRANSITION' };
  if (status !== S.CANCELLED && RANK[status] !== undefined && RANK[status] > RANK[currentStatus]) {
    return { action: 'apply', reason: 'FORWARD_JUMP' };
  }
  return { action: 'ignore', reason: 'INVALID_TRANSITION' };
}
