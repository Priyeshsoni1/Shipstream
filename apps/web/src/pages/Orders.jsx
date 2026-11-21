import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, pump } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorNote, usePoll } from '../components/ui.jsx';
import { OrdersTable } from './Dashboard.jsx';

const STATUSES = ['', 'PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'];

export function OrdersPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [status, setStatus] = useState('');
  const [cursors, setCursors] = useState([null]);
  const cursor = cursors[cursors.length - 1];

  const { data, error } = usePoll(
    async () => {
      await pump();
      const qs = new URLSearchParams({ limit: '15' });
      if (status) qs.set('status', status);
      if (cursor) qs.set('cursor', cursor);
      return (await api(`/api/orders?${qs}`)).data;
    },
    6000,
    true,
    [status, cursor],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Orders</h1>
          <p>Paged with keyset cursors, newest first.</p>
        </div>
        <div className="row">
          <label className="small muted" htmlFor="status">
            Status
          </label>
          <select
            id="status"
            value={status}
            style={{ width: 180 }}
            onChange={(e) => {
              setStatus(e.target.value);
              setCursors([null]);
            }}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s ? s.charAt(0) + s.slice(1).toLowerCase() : 'All statuses'}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="panel">
        <ErrorNote error={error} />
        {data?.data?.length === 0 && (
          <Empty
            title="Nothing here"
            action={
              user.role !== 'MERCHANT' && (
                <Link className="btn" to="/shop">
                  Browse products
                </Link>
              )
            }
          >
            No orders match this filter.
          </Empty>
        )}
        {data?.data?.length > 0 && (
          <OrdersTable orders={data.data} onOpen={(id) => navigate(`/orders/${id}`)} />
        )}
        <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
          <button
            className="btn ghost small"
            disabled={cursors.length === 1}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Newer
          </button>
          <button
            className="btn ghost small"
            disabled={!data?.nextCursor}
            onClick={() => setCursors([...cursors, data.nextCursor])}
          >
            Older
          </button>
        </div>
      </div>
    </>
  );
}
