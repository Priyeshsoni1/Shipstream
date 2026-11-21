import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, money, pump, shortId, when } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorNote, StatusChip, humanize, usePoll, useToast } from '../components/ui.jsx';
import { orderJourney, RouteMap } from '../components/RouteMap.jsx';

const FINAL = ['DELIVERED', 'CANCELLED', 'RETURNED'];

export function OrderDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  const { data, error, reload } = usePoll(
    async () => {
      await pump();
      const order = (await api(`/api/orders/${id}`)).data;
      const list = (await api(`/api/shipments?orderId=${id}`)).data.data;
      const shipment = list[0] ? (await api(`/api/shipments/${list[0].id}`)).data : null;
      return { order, shipment };
    },
    2500,
    true,
    [id],
  );

  const order = data?.order;
  const shipment = data?.shipment;
  const live = order && !FINAL.includes(order.status);

  async function cancel() {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/api/orders/${id}/cancel`, { method: 'POST', body: { reason: 'Changed my mind' } });
      toast('Order cancelled. Reserved stock is being released.');
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (error && !order) return <ErrorNote error={error} />;
  if (!order) return <p className="muted">Loading order…</p>;

  const journey = orderJourney(order, shipment);
  const canCancel = ['PENDING', 'CONFIRMED'].includes(order.status) && user.role !== 'MERCHANT';

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/orders" className="small">
            All orders
          </Link>
          <h1 className="code" style={{ marginTop: 6 }}>
            Order #{shortId(order.id)}
          </h1>
          <p>
            Placed {when(order.createdAt)} for {money(order.totalAmount, order.currency)}
          </p>
        </div>
        <div className="row">
          <StatusChip status={order.status} />
          {live && <span className="small muted">Updating live</span>}
          {canCancel && (
            <button className="btn danger" onClick={cancel} disabled={busy}>
              Cancel order
            </button>
          )}
        </div>
      </div>

      <ErrorNote error={actionError} />

      <div className="panel">
        <div className="panel-head">
          <h2>Journey</h2>
          {shipment && (
            <Link to={`/track/${shipment.trackingNumber}`} className="code">
              {shipment.trackingNumber}
            </Link>
          )}
        </div>
        <RouteMap {...journey} />
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="panel">
          <h2 style={{ marginBottom: 12 }}>Items</h2>
          <table className="table">
            <tbody>
              {order.items.map((i) => (
                <tr key={i.skuId}>
                  <td>
                    {i.productName}
                    <div className="small muted code">{i.skuCode}</div>
                  </td>
                  <td>× {i.quantity}</td>
                  <td style={{ textAlign: 'right' }}>
                    {money(Number(i.unitPrice) * i.quantity, order.currency)}
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={2}>
                  <strong>Total</strong>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <strong>{money(order.totalAmount, order.currency)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
          <h3 style={{ margin: '18px 0 6px' }}>Ship to</h3>
          <p className="muted">
            {order.shippingAddress.name}, {order.shippingAddress.line1}
            {order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ''},{' '}
            {order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.pincode}
          </p>
        </div>

        <div className="panel">
          <h2 style={{ marginBottom: 6 }}>What happened</h2>
          <p className="small muted" style={{ marginBottom: 8 }}>
            Each line is a state change written by a service reacting to an event.
          </p>
          <ul className="timeline">
            {timeline(order, shipment).map((t, i) => (
              <li key={i}>
                <span className={`dot ${t.tone}`} />
                <span>
                  <strong>{t.title}</strong>
                  <span className="small muted" style={{ display: 'block' }}>
                    {t.detail}
                  </span>
                </span>
                <span className="small muted">{when(t.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

function timeline(order, shipment) {
  const items = order.statusHistory.map((h) => ({
    at: h.at,
    title: h.from ? `${humanize(h.from)} to ${humanize(h.to).toLowerCase()}` : 'Order placed',
    detail: `${h.reason ?? ''} (order-service)`,
    tone: h.to === 'DELIVERED' ? 'green' : ['CANCELLED', 'RETURNED'].includes(h.to) ? 'red' : '',
  }));
  for (const e of shipment?.events ?? []) {
    items.push({
      at: e.occurredAt,
      title:
        e.status === 'CREATED' ? 'Shipping label created' : `Courier: ${humanize(e.status).toLowerCase()}`,
      detail: `${e.location ?? ''} (shipment-service)`,
      tone:
        e.status === 'DELIVERED'
          ? 'green'
          : ['FAILED_ATTEMPT', 'RTO', 'CANCELLED'].includes(e.status)
            ? 'red'
            : 'amber',
    });
  }
  return items.sort((a, b) => new Date(b.at) - new Date(a.at));
}
