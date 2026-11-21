import { useState } from 'react';
import { api, money } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorNote, usePoll, useToast } from '../components/ui.jsx';

export function ProductsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ name: '', price: '', description: '', code: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const scope = user.role === 'MERCHANT' ? `&merchantId=${user.id}` : '';
  const products = usePoll(
    async () => (await api(`/api/inventory/products?limit=50${scope}`)).data,
    0,
    false,
  );
  const warehouses = usePoll(async () => (await api('/api/inventory/warehouses')).data.data, 0, false);

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/inventory/products', {
        method: 'POST',
        body: {
          name: form.name,
          price: form.price,
          description: form.description,
          skus: form.code ? [{ code: form.code.toUpperCase() }] : [],
          ...(user.role === 'ADMIN' ? { merchantId: 'a0000000-0000-4000-8000-000000000002' } : {}),
        },
      });
      toast('Product created. Order service will learn about it from the event stream.');
      setForm({ name: '', price: '', description: '', code: '' });
      products.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function setStock(skuId, warehouseId, available) {
    try {
      await api(`/api/inventory/stock/${skuId}/${warehouseId}`, {
        method: 'PUT',
        body: { available: Number(available) },
      });
      toast('Stock updated');
      products.reload();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Products &amp; stock</h1>
          <p>
            {user.role === 'ADMIN'
              ? 'All merchants. New products are created for the demo merchant.'
              : 'Your catalogue and stock per warehouse.'}
          </p>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px', alignItems: 'start' }}>
        <div className="stack">
          <ErrorNote error={error} />
          {products.data?.data?.length === 0 && (
            <Empty title="No products yet">Create your first product with the form.</Empty>
          )}
          {products.data?.data?.map((p) => (
            <div className="panel" key={p.id}>
              <div className="panel-head">
                <div>
                  <h3>{p.name}</h3>
                  <span className="muted small">{money(p.price, p.currency)}</span>
                </div>
              </div>
              {p.skus.length === 0 && <p className="small muted">No SKUs yet.</p>}
              {p.skus.map((s) => (
                <div key={s.id} style={{ marginTop: 10 }}>
                  <div className="code small">
                    {s.code}{' '}
                    <span className="muted">
                      ({s.stock.available} available, {s.stock.reserved} reserved)
                    </span>
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    {(warehouses.data ?? []).map((w) => {
                      const row = s.stock.warehouses.find((x) => x.warehouseId === w.id);
                      return (
                        <StockCell
                          key={w.id}
                          label={w.city}
                          value={row?.available ?? 0}
                          onSave={(v) => setStock(s.id, w.id, v)}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>

        <form className="panel stack" onSubmit={create}>
          <h2>New product</h2>
          {[
            ['name', 'Name', 'text'],
            ['price', 'Price (INR)', 'number'],
            ['description', 'Description', 'text'],
            ['code', 'First SKU code', 'text'],
          ].map(([k, label, type]) => (
            <div className="field" key={k}>
              <label htmlFor={`p-${k}`}>{label}</label>
              <input
                id={`p-${k}`}
                className="input"
                type={type}
                step={type === 'number' ? '0.01' : undefined}
                value={form[k]}
                required={k !== 'description'}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </div>
          ))}
          <span className="hint">SKU codes use capitals, digits and dashes, like DESK-OAK-01.</span>
          <button className="btn" disabled={busy}>
            {busy ? 'Creating…' : 'Create product'}
          </button>
        </form>
      </div>
    </>
  );
}

function StockCell({ label, value, onSave }) {
  const [v, setV] = useState(value);
  const dirty = Number(v) !== value;
  return (
    <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span className="muted">{label}</span>
      <input
        className="input"
        type="number"
        min="0"
        value={v}
        onChange={(e) => setV(e.target.value)}
        style={{ width: 84, padding: '6px 8px' }}
      />
      {dirty && (
        <button type="button" className="btn small" onClick={() => onSave(v)}>
          Save
        </button>
      )}
    </label>
  );
}
