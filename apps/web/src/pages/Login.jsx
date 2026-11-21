import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { ErrorNote } from '../components/ui.jsx';
import { RouteMap } from '../components/RouteMap.jsx';
import { Logo } from '../App.jsx';

const DEMO = [
  {
    role: 'Customer',
    email: 'customer@shipstream.dev',
    password: 'Customer@12345',
    note: 'Shop and follow your orders',
  },
  {
    role: 'Merchant',
    email: 'merchant@shipstream.dev',
    password: 'Merchant@12345',
    note: 'Manage products and stock',
  },
  {
    role: 'Admin',
    email: 'admin@shipstream.dev',
    password: 'Admin@12345',
    note: 'Everything, plus queues and DLQs',
  },
];

const PREVIEW = [
  { key: 'a', label: 'Order placed' },
  { key: 'b', label: 'Stock reserved' },
  { key: 'c', label: 'Picked up' },
  { key: 'd', label: 'In transit' },
  { key: 'e', label: 'Delivered' },
];

export function LoginPage() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '', name: '', role: 'CUSTOMER' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e, override) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'register' && !override) await register(form);
      else await login(override?.email ?? form.email, override?.password ?? form.password);
      navigate('/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <section className="login-art">
        <div
          className="row"
          style={{ color: '#fff', fontWeight: 800, fontStretch: '125%', fontSize: '1.15rem' }}
        >
          <Logo /> ShipStream
        </div>
        <div>
          <h1>Every order, followed from cart to doorstep.</h1>
          <p>
            Orders, stock, shipments and emails run as separate services that talk only through events. Place
            an order and watch each service pick it up.
          </p>
        </div>
        <div style={{ background: '#222c40', borderRadius: 14, padding: '10px 8px' }}>
          <RouteMap stops={PREVIEW} current={3} dark />
        </div>
        <Link to="/track" style={{ color: '#F2A900', fontWeight: 650 }}>
          Track a parcel without signing in
        </Link>
      </section>

      <section className="login-form">
        <h2>{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          {mode === 'login' ? 'Use a demo account or your own.' : 'Customers shop; merchants list products.'}
        </p>

        <form className="stack" style={{ marginTop: 22 }} onSubmit={submit}>
          {mode === 'register' && (
            <div className="field">
              <label htmlFor="name">Full name</label>
              <input
                id="name"
                className="input"
                value={form.name}
                onChange={set('name')}
                required
                autoComplete="name"
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              className="input"
              value={form.email}
              onChange={set('email')}
              required
              autoComplete="email"
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              className="input"
              value={form.password}
              onChange={set('password')}
              required
              minLength={mode === 'register' ? 8 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
            {mode === 'register' && (
              <span className="hint">At least 8 characters with a letter and a digit.</span>
            )}
          </div>
          {mode === 'register' && (
            <div className="field">
              <label htmlFor="role">Account type</label>
              <select id="role" value={form.role} onChange={set('role')}>
                <option value="CUSTOMER">Customer</option>
                <option value="MERCHANT">Merchant</option>
              </select>
            </div>
          )}
          <ErrorNote error={error} />
          <button className="btn" disabled={busy}>
            {busy ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <button
          className="btn ghost"
          style={{ marginTop: 12 }}
          onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
        >
          {mode === 'login' ? 'Create a new account' : 'I already have an account'}
        </button>

        {mode === 'login' && (
          <div style={{ marginTop: 28 }}>
            <h3>Demo accounts</h3>
            <div className="demo-accounts">
              {DEMO.map((d) => (
                <button key={d.role} type="button" disabled={busy} onClick={() => submit(null, d)}>
                  <span>
                    <strong>{d.role}</strong>
                    <span className="muted small" style={{ display: 'block' }}>
                      {d.note}
                    </span>
                  </span>
                  <span className="small muted">{d.email}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
