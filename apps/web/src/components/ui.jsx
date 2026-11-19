import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ORDER_TONE = {
  PENDING: 'amber',
  CONFIRMED: 'blue',
  SHIPPED: 'blue',
  DELIVERED: 'green',
  CANCELLED: 'red',
  RETURNED: 'red',
};
const SHIP_TONE = {
  CREATED: '',
  PICKED_UP: 'blue',
  IN_TRANSIT: 'blue',
  OUT_FOR_DELIVERY: 'amber',
  FAILED_ATTEMPT: 'red',
  DELIVERED: 'green',
  RTO: 'red',
  CANCELLED: 'red',
  SENT: 'green',
  FAILED: 'red',
};

export const humanize = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());

export function StatusChip({ status, kind = 'order' }) {
  const tone = (kind === 'order' ? ORDER_TONE : SHIP_TONE)[status] ?? '';
  return <span className={`chip ${tone}`}>{status === 'RTO' ? 'Returned to origin' : humanize(status)}</span>;
}

export function Field({ label, hint, children }) {
  return (
    <div className="field">
      <label>
        {label}
        {children}
      </label>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function Empty({ title, children, action }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{children}</p>
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return (
    <div className="alert" role="alert">
      {error.message}
      {error.code && <span className="small"> ({error.code})</span>}
    </div>
  );
}

const ToastContext = createContext(() => {});
export function ToastProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const timer = useRef();
  const show = useCallback((text) => {
    setMsg(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {msg && (
        <div className="toast" role="status">
          {msg}
        </div>
      )}
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);

/** Runs `fn` now and every `ms` while `active`; returns { data, error, reload }. */
export function usePoll(fn, ms, active = true, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    try {
      setData(await fnRef.current());
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => {
    reload();
    if (!active || !ms) return undefined;
    const id = setInterval(reload, ms);
    return () => clearInterval(id);
  }, [active, ms, reload, ...deps]);
  return { data, error, reload };
}
