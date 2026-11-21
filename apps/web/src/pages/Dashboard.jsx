import { Link, useNavigate } from 'react-router-dom';
import { api, money, pump, shortId, when } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorNote, StatusChip, usePoll } from '../components/ui.jsx';

const ORDER = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'];
const LABEL = {
  PENDING: 'Awaiting stock',
  CONFIRMED: 'Ready to ship',
  SHIPPED: 'With courier',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  RETURNED: 'Returned',
};

export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const stats = usePoll(async () => (await api('/api/orders/stats')).data, 5000);
  const recent = usePoll(async () => {
    await pump();
    return (await api('/api/orders?limit=6')).data;
  }, 5000);

  const counts = stats.data?.byStatus ?? {};
  const greeting = {
    CUSTOMER: 'Your orders at a glance.',
    MERCHANT: 'Orders for your products.',
    ADMIN: 'Every order on the platform.',
  }[user.role];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hello, {user.name.split(' ')[0]}</h1>
          <p>{greeting}</p>
        </div>
        {user.role !== 'MERCHANT' && (
          <Link className="btn" to="/shop">
            Place an order
          </Link>
        )}
      </div>

      <div className="stats" aria-label="Orders by status">
        {ORDER.map((s) => (
          <div className="stat" key={s}>
            <div className="n">{counts[s] ?? 0}</div>
            <div className="l">{LABEL[s]}</div>
          </div>
        ))}
      </div>

      <div className="panel" style={{ marginTop: 20 }}>
        <div className="panel-head">
          <h2>Latest orders</h2>
          <Link to="/orders">See all orders</Link>
        </div>
        <ErrorNote error={recent.error} />
        {recent.data?.data?.length === 0 && (
          <Empty
            title="No orders yet"
            action={
              user.role !== 'MERCHANT' && (
                <Link className="btn" to="/shop">
                  Browse products
                </Link>
              )
            }
          >
            {user.role === 'MERCHANT'
              ? 'Orders for your products will appear here as soon as customers check out.'
              : 'Place your first order and follow it through stock reservation, pickup and delivery.'}
          </Empty>
        )}
        {recent.data?.data?.length > 0 && (
          <OrdersTable orders={recent.data.data} onOpen={(id) => navigate(`/orders/${id}`)} />
        )}
      </div>
    </>
  );
}

export function OrdersTable({ orders, onOpen }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Order</th>
          <th>Items</th>
          <th>Total</th>
          <th>Status</th>
          <th>Placed</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((o) => (
          <tr
            key={o.id}
            className="link-row"
            tabIndex={0}
            onClick={() => onOpen(o.id)}
            onKeyDown={(e) => e.key === 'Enter' && onOpen(o.id)}
          >
            <td className="code">#{shortId(o.id)}</td>
            <td>
              {o.items[0]?.productName}
              {o.items.length > 1 && <span className="muted"> and {o.items.length - 1} more</span>}
            </td>
            <td>{money(o.totalAmount, o.currency)}</td>
            <td>
              <StatusChip status={o.status} />
            </td>
            <td className="muted small">{when(o.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
