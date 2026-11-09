/** Pure courier journey logic (unit-tested; randomness injected). */

const HUBS = [
  'Bhiwandi Sort Centre',
  'Nagpur Transit Hub',
  'Hyderabad Gateway',
  'Bengaluru Air Hub',
  'Delhi Linehaul Hub',
];

/**
 * @param {{ status: string, failures: number }} state
 * @param {{ failedAttemptPct: number, rtoPct: number }} odds
 * @param {() => number} rand returns [0, 1)
 * @returns {string | null} next status, or null when the journey is over
 */
export function nextStatus(state, odds, rand = Math.random) {
  switch (state.status) {
    case 'CREATED':
      return 'PICKED_UP';
    case 'PICKED_UP':
      return 'IN_TRANSIT';
    case 'IN_TRANSIT':
      return 'OUT_FOR_DELIVERY';
    case 'OUT_FOR_DELIVERY':
      return rand() * 100 < odds.failedAttemptPct ? 'FAILED_ATTEMPT' : 'DELIVERED';
    case 'FAILED_ATTEMPT':
      // Up to 3 attempts, then return to origin. Each failure may also end in RTO early.
      if (state.failures >= 3 || rand() * 100 < odds.rtoPct) return 'RTO';
      return 'OUT_FOR_DELIVERY';
    default:
      return null;
  }
}

export const isFinal = (status) => status === 'DELIVERED' || status === 'RTO';

export function locationFor(status, rand = Math.random) {
  switch (status) {
    case 'PICKED_UP':
      return 'Picked up from seller warehouse';
    case 'IN_TRANSIT':
      return HUBS[Math.floor(rand() * HUBS.length)];
    case 'OUT_FOR_DELIVERY':
      return 'Local delivery station';
    case 'FAILED_ATTEMPT':
      return 'Customer not available';
    case 'DELIVERED':
      return 'Delivered at doorstep';
    case 'RTO':
      return 'Returning to seller';
    default:
      return null;
  }
}
