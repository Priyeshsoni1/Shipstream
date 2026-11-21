import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorNote, usePoll, useToast } from '../components/ui.jsx';

const DEFAULT_ADDRESS = {
  name: '',
  line1: '221 Linking Road',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400050',
  phone: '9876543210',
};

export function ShopPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState({}); // skuId → { qty, sku, product }
  const [address, setAddress] = useState({ ...DEFAULT_ADDRESS, name: user.name });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const catalog = usePoll(
    async () =>
      (
        await api(
          `/api/inventory/products?limit=50${search ? `&search=${encodeURIComponent(search)}` : ''}`,
          { auth: false },
        )
      ).data,
    0,
    false,
    [search],
  );

  const lines = Object.values(cart).filter((l) => l.qty > 0);
  const total = lines.reduce((n, l) => n + Number(l.product.price) * l.qty, 0);
  const merchant = lines[0]?.product.merchantId;

  const add = (product, sku, delta) =>
    setCart((c) => {
      const cur = c[sku.id]?.qty ?? 0;
      const qty = Math.max(0, Math.min(cur + delta, 20));
      return { ...c, [sku.id]: { qty, sku, product } };
    });

  async function checkout() {
    setBusy(true);
    setError(null);
    try {
      // A fresh key per checkout click; a network retry of *this* request reuses it.
      const key = crypto.randomUUID();
      const body = {
        items: lines.map((l) => ({ skuId: l.sku.id, quantity: l.qty })),
        shippingAddress: address,
      };
      const { data } = await api('/api/orders', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': key },
      });
      toast('Order placed. Reserving stock now.');
      navigate(`/orders/${data.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const products = catalog.data?.data ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Shop</h1>
          <p>Live stock from the inventory service. The catalog is cached in Redis for 60 seconds.</p>
        </div>
        <input
          className="input"
          style={{ maxWidth: 280 }}
          placeholder="Search products"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search products"
        />
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 20, alignItems: 'start' }}
        className="shop-grid"
      >
        <div className="grid grid-3">
          {catalog.error && <ErrorNote error={catalog.error} />}
          {catalog.data && products.length === 0 && (
            <Empty title="No products found">Try a different search.</Empty>
          )}
          {products.map((p) => (
            <article className="panel product" key={p.id}>
              <h3>{p.name}</h3>
              <p className="small muted">{p.description}</p>
              <div className="price">{money(p.price, p.currency)}</div>
              {p.skus.map((s) => {
                const qty = cart[s.id]?.qty ?? 0;
                const otherMerchant = merchant && merchant !== p.merchantId;
                return (
                  <div key={s.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="small">
                      {Object.values(s.attributes).join(', ') || s.code}
                      <span
                        className={s.stock.available > 0 ? 'muted' : ''}
                        style={{ display: 'block', color: s.stock.available ? undefined : 'var(--red)' }}
                      >
                        {s.stock.available > 0 ? `${s.stock.available} in stock` : 'Out of stock'}
                      </span>
                    </span>
                    <span className="qty">
                      <button
                        aria-label={`Remove one ${s.code}`}
                        onClick={() => add(p, s, -1)}
                        disabled={!qty}
                      >
                        −
                      </button>
                      <span>{qty}</span>
                      <button
                        aria-label={`Add one ${s.code}`}
                        onClick={() => add(p, s, 1)}
                        disabled={otherMerchant}
                        title={otherMerchant ? 'One merchant per order' : undefined}
                      >
                        +
                      </button>
                    </span>
                  </div>
                );
              })}
            </article>
          ))}
        </div>

        <aside className="panel cart">
          <h2>Your cart</h2>
          {lines.length === 0 ? (
            <p className="muted" style={{ marginTop: 8 }}>
              Add something to start. Try ordering more keyboards than exist to see a rejection.
            </p>
          ) : (
            <table className="table" style={{ marginTop: 8 }}>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.sku.id}>
                    <td>
                      {l.product.name}
                      <div className="small muted code">{l.sku.code}</div>
                    </td>
                    <td>× {l.qty}</td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <strong>Total</strong>
                  </td>
                  <td>
                    <strong>{money(total)}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          )}
          <h3 style={{ margin: '18px 0 10px' }}>Deliver to</h3>
          <div className="stack">
            {[
              ['name', 'Name'],
              ['line1', 'Address'],
              ['city', 'City'],
              ['state', 'State'],
              ['pincode', 'Pincode'],
            ].map(([k, label]) => (
              <div className="field" key={k}>
                <label htmlFor={`addr-${k}`}>{label}</label>
                <input
                  id={`addr-${k}`}
                  className="input"
                  value={address[k]}
                  onChange={(e) => setAddress({ ...address, [k]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <div style={{ marginTop: 14 }}>
            <ErrorNote error={error} />
          </div>
          <button
            className="btn"
            style={{ width: '100%', justifyContent: 'center', marginTop: 12 }}
            disabled={!lines.length || busy}
            onClick={checkout}
          >
            {busy ? 'Placing order…' : `Place order${lines.length ? ` for ${money(total)}` : ''}`}
          </button>
        </aside>
      </div>
      <style>{`@media (max-width: 1000px) { .shop-grid { grid-template-columns: 1fr !important; } }`}</style>
    </>
  );
}
