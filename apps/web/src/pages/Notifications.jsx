import { useState } from 'react';
import { api, pump, when } from '../api.js';
import { Empty, ErrorNote, StatusChip, usePoll } from '../components/ui.jsx';

export function NotificationsPage() {
  const [openId, setOpenId] = useState(null);
  const list = usePoll(async () => {
    await pump();
    return (await api('/api/notifications?limit=30')).data;
  }, 6000);
  const detail = usePoll(
    async () => (openId ? (await api(`/api/notifications/${openId}`)).data : null),
    0,
    false,
    [openId],
  );

  const items = list.data?.data ?? [];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p>Emails sent by the notification service. In the demo they go to an Ethereal test inbox.</p>
        </div>
      </div>
      <ErrorNote error={list.error} />
      {list.data && items.length === 0 && (
        <Empty title="No emails yet">
          You will get one when an order is confirmed, shipped or delivered.
        </Empty>
      )}
      {items.length > 0 && (
        <div
          className="grid"
          style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr)', alignItems: 'start' }}
        >
          <div className="panel" style={{ padding: 8 }}>
            <table className="table">
              <tbody>
                {items.map((n) => (
                  <tr
                    key={n.id}
                    className="link-row"
                    tabIndex={0}
                    onClick={() => setOpenId(n.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setOpenId(n.id)}
                    style={openId === n.id ? { background: '#f2f6ff' } : undefined}
                  >
                    <td>
                      <strong>{n.subject}</strong>
                      <div className="small muted">{when(n.createdAt)}</div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <StatusChip status={n.status} kind="shipment" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel">
            {!detail.data && <p className="muted">Select an email to preview it.</p>}
            {detail.data && (
              <div className="stack">
                <div className="row">
                  <h3>{detail.data.subject}</h3>
                  <span className="spacer" />
                  {detail.data.previewUrl && (
                    <a href={detail.data.previewUrl} target="_blank" rel="noreferrer">
                      Open in Ethereal
                    </a>
                  )}
                </div>
                <span className="small muted">
                  To {detail.data.recipient ?? 'no address'}, {detail.data.attempts} send attempt
                  {detail.data.attempts === 1 ? '' : 's'}
                  {detail.data.lastError ? `, last error: ${detail.data.lastError}` : ''}
                </span>
                <iframe title="Email preview" className="mail-preview" sandbox="" srcDoc={detail.data.html} />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
