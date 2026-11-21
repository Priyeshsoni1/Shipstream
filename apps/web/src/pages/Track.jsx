import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, pump, when } from '../api.js';
import { ErrorNote, StatusChip } from '../components/ui.jsx';
import { RouteMap, shipmentJourney } from '../components/RouteMap.jsx';
import { useAuth } from '../auth.jsx';
import { Logo } from '../App.jsx';

const FINAL = ['DELIVERED', 'RTO', 'CANCELLED'];

export function TrackPage() {
  const { trackingNumber } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [input, setInput] = useState(trackingNumber ?? '');
  const [result, setResult] = useState(null);
  const [cache, setCache] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!trackingNumber) return undefined;
    let stop = false;
    async function load() {
      try {
        const { data, headers } = await api(`/api/shipments/track/${encodeURIComponent(trackingNumber)}`, {
          auth: false,
        });
        if (stop) return;
        setResult(data);
        setCache(headers.get('x-cache'));
        setError(null);
        return data;
      } catch (err) {
        if (!stop) {
          setResult(null);
          setError(err);
        }
      }
    }
    load();
    const id = setInterval(async () => {
      await pump();
      const data = await load();
      if (data && FINAL.includes(data.status)) clearInterval(id);
    }, 4000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [trackingNumber]);

  const journey = result ? shipmentJourney(result) : null;

  return (
    <div className="public">
      <header className="public-top">
        <Link to="/" className="brand">
          <Logo /> ShipStream
        </Link>
        <Link to={user ? '/' : '/login'} className="btn ghost small">
          {user ? 'Back to console' : 'Sign in'}
        </Link>
      </header>

      <section className="track-hero">
        <h1>Where is my parcel?</h1>
        <p>Enter the tracking number from your shipping email. Updates arrive straight from the courier.</p>
        <form
          className="track-form"
          onSubmit={(e) => {
            e.preventDefault();
            const tn = input.trim().toUpperCase();
            if (tn) navigate(`/track/${tn}`);
          }}
        >
          <input
            className="input"
            aria-label="Tracking number"
            placeholder="SS7K2M9QX4LP"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={12}
            autoFocus
          />
          <button className="btn">Track</button>
        </form>
      </section>

      <section className="track-result">
        {error && (
          <ErrorNote
            error={
              error.status === 404
                ? { message: 'We could not find that tracking number. Check it against your shipping email.' }
                : error
            }
          />
        )}
        {result && (
          <div className="panel">
            <div className="panel-head">
              <div>
                <div className="code wide" style={{ fontSize: '1.35rem' }}>
                  {result.trackingNumber}
                </div>
                <div className="muted small">
                  {result.carrier}, to {result.destination.city}, {result.destination.state}{' '}
                  {result.destination.pincode}
                </div>
              </div>
              <div className="row">
                <StatusChip status={result.status} kind="shipment" />
                {cache && (
                  <span className="small muted" title="Served from the Redis cache-aside layer">
                    cache {cache.toLowerCase()}
                  </span>
                )}
              </div>
            </div>
            <RouteMap {...journey} />
            <h3 style={{ margin: '18px 0 6px' }}>Courier updates</h3>
            <ul className="timeline">
              {[...result.events].reverse().map((e, i) => (
                <li key={`${e.status}-${i}`}>
                  <span
                    className={`dot ${e.status === 'DELIVERED' ? 'green' : ['FAILED_ATTEMPT', 'RTO', 'CANCELLED'].includes(e.status) ? 'red' : e.status === 'OUT_FOR_DELIVERY' ? 'amber' : ''}`}
                  />
                  <span>
                    <StatusChip status={e.status} kind="shipment" />
                    <span style={{ marginLeft: 10 }}>{e.location}</span>
                  </span>
                  <span className="small muted">{when(e.occurredAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
