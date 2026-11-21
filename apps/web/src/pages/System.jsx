import { useState } from 'react';
import { api } from '../api.js';
import { ErrorNote, usePoll, useToast } from '../components/ui.jsx';

const SERVICES = [
  { key: 'orders', name: 'order-service', outbox: true },
  { key: 'inventory', name: 'inventory-service', outbox: true },
  { key: 'shipments', name: 'shipment-service', outbox: true },
  { key: 'notifications', name: 'notification-service', outbox: false },
];

export function SystemPage() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Queues &amp; outbox</h1>
          <p>
            Each service owns an outbox table and a queue with retry tiers (5s, 30s, 2m) and a dead-letter
            queue.
          </p>
        </div>
      </div>
      <div className="grid grid-2">
        {SERVICES.map((s) => (
          <ServicePanel key={s.key} svc={s} />
        ))}
      </div>
    </>
  );
}

function ServicePanel({ svc }) {
  const toast = useToast();
  const [error, setError] = useState(null);
  const health = usePoll(async () => {
    const res = await fetch(`/api/${svc.key}/health/ready`);
    return res.json();
  }, 5000);
  const outbox = usePoll(
    async () => (svc.outbox ? (await api(`/api/${svc.key}/admin/outbox/stats`)).data : null),
    5000,
  );
  const dlq = usePoll(async () => (await api(`/api/${svc.key}/admin/dlq?limit=5`)).data, 5000);

  async function replay() {
    try {
      const { data } = await api(`/api/${svc.key}/admin/dlq/replay`, {
        method: 'POST',
        body: { limit: 100 },
      });
      toast(`Replayed ${data.replayed} message${data.replayed === 1 ? '' : 's'} into ${svc.name}.events`);
      dlq.reload();
    } catch (err) {
      setError(err);
    }
  }

  const checks = health.data?.checks ?? {};
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 style={{ fontSize: 'var(--step-1)' }}>{svc.name}</h2>
        <span className={`chip ${health.data?.status === 'ready' ? 'green' : 'red'}`}>
          {health.data?.status ?? 'checking'}
        </span>
      </div>
      <div className="row small muted" style={{ marginBottom: 14 }}>
        {Object.entries(checks).map(([k, v]) => (
          <span key={k}>
            {k} {v.status === 'up' ? `${v.latencyMs} ms` : 'down'}
          </span>
        ))}
      </div>
      <div className="stats" style={{ marginBottom: 14 }}>
        {svc.outbox && (
          <>
            <div className="stat">
              <div className="n">{outbox.data?.pending ?? '–'}</div>
              <div className="l">Outbox pending</div>
            </div>
            <div className="stat">
              <div className="n">{outbox.data?.published ?? '–'}</div>
              <div className="l">Published</div>
            </div>
          </>
        )}
        <div className="stat">
          <div className="n" style={{ color: dlq.data?.count ? 'var(--red)' : undefined }}>
            {dlq.data?.count ?? '–'}
          </div>
          <div className="l">In DLQ</div>
        </div>
      </div>
      <ErrorNote error={error || dlq.error} />
      {dlq.data?.messages?.length > 0 && (
        <ul className="timeline">
          {dlq.data.messages.map((m, i) => (
            <li key={i}>
              <span className="dot red" />
              <span>
                <strong>{m.eventType ?? 'unparseable message'}</strong>
                <span className="small muted" style={{ display: 'block' }}>
                  {m.reason}
                </span>
              </span>
              <span className="small muted">{m.retryCount} retries</span>
            </li>
          ))}
        </ul>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn ghost small" onClick={replay} disabled={!dlq.data?.count}>
          Replay dead letters
        </button>
        <a className="small" href={`/api/${svc.key}/docs`} target="_blank" rel="noreferrer">
          API docs
        </a>
      </div>
    </section>
  );
}
