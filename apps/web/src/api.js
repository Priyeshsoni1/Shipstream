// Tiny API client: bearer token, automatic refresh-token rotation, consistent errors.
const STORAGE_KEY = 'shipstream.session';

export function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? null;
  } catch {
    return null;
  }
}

export function saveSession(session) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode); session stays in memory */
  }
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code ?? 'HTTP_ERROR';
    this.details = body?.error?.details ?? {};
  }
}

let session = loadSession();
let refreshing = null;
const listeners = new Set();

export const getSession = () => session;
export function setSession(next) {
  session = next;
  saveSession(next);
  listeners.forEach((fn) => fn(next));
}
export const onSessionChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));

async function refresh() {
  if (!session?.refreshToken)
    throw new ApiError(401, { error: { code: 'AUTH_MISSING_TOKEN', message: 'Please sign in' } });
  refreshing ??= fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  })
    .then(async (res) => {
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setSession(null);
        throw new ApiError(res.status, body);
      }
      setSession({ user: body.user, accessToken: body.accessToken, refreshToken: body.refreshToken });
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/**
 * @param {string} path e.g. '/api/orders'
 * @param {{ method?: string, body?: unknown, headers?: Record<string,string>, auth?: boolean }} [opts]
 */
export async function api(path, { method = 'GET', body, headers = {}, auth = true } = {}, retried = false) {
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401 && auth && !retried && data?.error?.code === 'AUTH_TOKEN_EXPIRED') {
    await refresh();
    return api(path, { method, body, headers, auth }, true);
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return { data, headers: res.headers, status: res.status };
}

/**
 * On Vercel there are no background workers: this nudges the saga forward.
 * Behind Nginx/Docker the route doesn't exist and the call is a harmless 404.
 */
let pumpAvailable = true;
export async function pump() {
  if (!pumpAvailable) return;
  try {
    const res = await fetch('/api/system/pump', { method: 'POST' });
    if (res.status === 404) pumpAvailable = false;
  } catch {
    /* offline */
  }
}

export const money = (amount, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(
    Number(amount),
  );

export const when = (iso) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : '';

export const shortId = (id) =>
  String(id ?? '')
    .slice(0, 8)
    .toUpperCase();
