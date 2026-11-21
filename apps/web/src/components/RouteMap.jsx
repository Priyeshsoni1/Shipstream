import { when } from '../api.js';

const W = 960;
const Y = 54;
const PAD = 56;
const BLUE = '#2457D6';
const GREY = '#DDE2EA';
const AMBER = '#F2A900';
const RED = '#D2453F';
const GREEN = '#1C9A6A';

/**
 * A transit-map style journey. Every stop is a station on one line; the parcel sits at the
 * current station. Failed delivery attempts and returns branch off the main line.
 *
 * @param {{
 *   stops: { key: string, label: string, at?: string }[],
 *   current: number,                       // index of the current station (-1 = not started)
 *   branch?: { from: number, label: string, at?: string, tone: 'amber' | 'red' } | null,
 *   halted?: { label: string } | null,     // cancelled journeys
 *   done?: boolean,
 * }} props
 */
export function RouteMap({ stops, current, branch = null, halted = null, done = false, dark = false }) {
  const step = (W - PAD * 2) / Math.max(1, stops.length - 1);
  const x = (i) => PAD + i * step;
  const progressX = current < 0 ? PAD : x(Math.min(current, stops.length - 1));
  const height = branch ? 172 : 128;
  const tone = halted ? RED : done ? GREEN : BLUE;
  const branchColor = branch?.tone === 'red' ? RED : AMBER;
  const parcelAt = branch ? null : halted ? null : current;

  return (
    <div className={`route${dark ? ' dark' : ''}`}>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={describe(stops, current, branch, halted)}>
        <line
          x1={PAD}
          y1={Y}
          x2={W - PAD}
          y2={Y}
          stroke={dark ? '#3a4660' : GREY}
          strokeWidth="8"
          strokeLinecap="round"
        />
        {current >= 0 && (
          <line x1={PAD} y1={Y} x2={progressX} y2={Y} stroke={tone} strokeWidth="8" strokeLinecap="round" />
        )}

        {branch && (
          <g>
            <path
              d={`M ${x(branch.from)} ${Y} V ${Y + 62} Q ${x(branch.from)} ${Y + 78} ${x(branch.from) + 16} ${Y + 78} H ${x(branch.from) + 150}`}
              fill="none"
              stroke={branchColor}
              strokeWidth="8"
              strokeLinecap="round"
            />
            <circle cx={x(branch.from) + 150} cy={Y + 78} r="12" fill={branchColor} />
            <Parcel cx={x(branch.from) + 150} cy={Y + 78} />
            <text x={x(branch.from) + 172} y={Y + 76} className="stop-label on">
              {branch.label}
            </text>
            {branch.at && (
              <text x={x(branch.from) + 172} y={Y + 92} className="stop-time">
                {when(branch.at)}
              </text>
            )}
          </g>
        )}

        {stops.map((s, i) => {
          const reached = i <= current;
          const isCurrent = i === parcelAt;
          const stroke = reached ? tone : '#B9C2D0';
          return (
            <g key={s.key}>
              {isCurrent ? (
                <>
                  <circle cx={x(i)} cy={Y} r="14" fill={done ? GREEN : AMBER} />
                  <Parcel cx={x(i)} cy={Y} />
                </>
              ) : (
                <circle cx={x(i)} cy={Y} r="9" fill="#fff" stroke={stroke} strokeWidth="4" />
              )}
              {halted && i === current + 1 && (
                <g stroke={RED} strokeWidth="4" strokeLinecap="round">
                  <line x1={x(i) - 7} y1={Y - 7} x2={x(i) + 7} y2={Y + 7} />
                  <line x1={x(i) + 7} y1={Y - 7} x2={x(i) - 7} y2={Y + 7} />
                </g>
              )}
              <text x={x(i)} y={Y + 36} textAnchor="middle" className={`stop-label${reached ? ' on' : ''}`}>
                {s.label}
              </text>
              {s.at && (
                <text x={x(i)} y={Y + 52} textAnchor="middle" className="stop-time">
                  {when(s.at)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {halted && (
        <p className="small" style={{ color: RED, marginTop: 4 }}>
          {halted.label}
        </p>
      )}
    </div>
  );
}

function Parcel({ cx, cy }) {
  return (
    <g className="parcel" aria-hidden="true">
      <rect x={cx - 6} y={cy - 6} width="12" height="12" rx="2" fill="#fff" />
      <line x1={cx - 6} y1={cy - 1} x2={cx + 6} y2={cy - 1} stroke="#1A2232" strokeWidth="1.6" />
      <line x1={cx} y1={cy - 6} x2={cx} y2={cy - 1} stroke="#1A2232" strokeWidth="1.6" />
    </g>
  );
}

function describe(stops, current, branch, halted) {
  if (halted) return `Journey stopped: ${halted.label}`;
  if (branch) return `${branch.label} after ${stops[branch.from]?.label}`;
  return current >= 0 ? `Current stop: ${stops[current]?.label}` : 'Not started';
}

const SHIP_ORDER = ['CREATED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const SHIP_LABEL = {
  CREATED: 'Label created',
  PICKED_UP: 'Picked up',
  IN_TRANSIT: 'In transit',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
};

/** Builds RouteMap props for a shipment (public tracking). */
export function shipmentJourney(shipment) {
  const events = shipment?.events ?? [];
  const lastAt = (status) => [...events].reverse().find((e) => e.status === status)?.occurredAt;
  const stops = SHIP_ORDER.map((k) => ({ key: k, label: SHIP_LABEL[k], at: lastAt(k) }));
  return journeyFor(shipment?.status, stops, 0, lastAt);
}

/**
 * Builds the full saga journey for an order: order stations followed by shipment stations.
 */
export function orderJourney(order, shipment) {
  const hist = order?.statusHistory ?? [];
  const at = (s) => hist.find((h) => h.to === s)?.at;
  const events = shipment?.events ?? [];
  const lastAt = (status) => [...events].reverse().find((e) => e.status === status)?.occurredAt;

  const stops = [
    { key: 'PLACED', label: 'Order placed', at: at('PENDING') },
    { key: 'RESERVED', label: 'Stock reserved', at: at('CONFIRMED') },
    ...SHIP_ORDER.map((k) => ({ key: k, label: SHIP_LABEL[k], at: lastAt(k) })),
  ];

  if (!order) return { stops, current: -1 };
  if (order.status === 'CANCELLED') {
    const reachedConfirmed = Boolean(at('CONFIRMED'));
    const idx = shipment?.status === 'CANCELLED' || reachedConfirmed ? 1 : 0;
    return { stops, current: idx, halted: { label: `Cancelled: ${order.cancelReason ?? 'by request'}` } };
  }
  if (order.status === 'PENDING') return { stops, current: 0 };
  if (!shipment) return { stops, current: 1 };
  return journeyFor(shipment.status, stops, 2, lastAt);
}

function journeyFor(status, stops, offset, lastAt) {
  const idx = (s) => offset + SHIP_ORDER.indexOf(s);
  switch (status) {
    case 'FAILED_ATTEMPT':
      return {
        stops,
        current: idx('OUT_FOR_DELIVERY'),
        branch: {
          from: idx('OUT_FOR_DELIVERY'),
          label: 'Delivery attempt failed',
          at: lastAt('FAILED_ATTEMPT'),
          tone: 'amber',
        },
      };
    case 'RTO':
      return {
        stops,
        current: idx('OUT_FOR_DELIVERY'),
        branch: {
          from: idx('OUT_FOR_DELIVERY'),
          label: 'Returning to seller',
          at: lastAt('RTO'),
          tone: 'red',
        },
      };
    case 'CANCELLED':
      return { stops, current: idx('CREATED'), halted: { label: 'Shipment cancelled before pickup' } };
    case 'DELIVERED':
      return { stops, current: idx('DELIVERED'), done: true };
    default:
      return { stops, current: status ? idx(status) : offset - 1 };
  }
}
