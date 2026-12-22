type Filter = Record<string, unknown>;
type Response = { data: any; error: Error | null };
// Use the same-origin Vite proxy in development. This prevents browser CORS
// and localhost-resolution failures while retaining VITE_API_URL for deployed
// environments that provide an explicit API origin.
const API = import.meta.env.VITE_API_URL || '/api';

type Session = { access_token?: string; user?: any; expires_at?: number };
type Listener = (event: string, session: Session | null) => void;
const listeners = new Set<Listener>();
const SESSION_KEY = 'aslenix_local_session';

const tokenExpiry = (token?: string) => {
  try {
    const payload = token?.split('.')[1];
    if (!payload) return null;
    const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof decoded.exp === 'number' ? decoded.exp : null;
  } catch { return null; }
};

const clearSession = (event = 'SIGNED_OUT') => {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem('aslenix_user');
  listeners.forEach(listener => listener(event, null));
};

const readSession = (store: Storage): Session | null => {
  try {
    const session = JSON.parse(store.getItem(SESSION_KEY) || 'null') as Session | null;
    if (!session?.access_token || !session?.user) return null;
    const expiresAt = session.expires_at ?? tokenExpiry(session.access_token);
    if (!expiresAt || expiresAt <= Math.floor(Date.now() / 1000)) return null;
    return { ...session, expires_at: expiresAt };
  } catch { return null; }
};

// Prefer a valid persistent session, then the current-tab session.  This also
// prevents an old malformed/expired value from shadowing a valid session.
const getSession = (): Session | null => {
  const persistent = readSession(localStorage);
  const temporary = readSession(sessionStorage);
  if (persistent || temporary) return persistent || temporary;
  if (localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY)) clearSession('TOKEN_EXPIRED');
  return null;
};

async function request(path: string, init?: RequestInit): Promise<any> {
  const session = getSession(); const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json'); if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
  let response: globalThis.Response;
  try {
    response = await fetch(`${API}${path}`, { ...init, headers });
  } catch (error) {
    if (error instanceof TypeError && /fetch/i.test(error.message)) {
      throw new Error('The ASLENIX service cannot be reached. Check your connection and try again.');
    }
    throw error;
  }
  if (!response.ok) {
    const message = (await response.json().catch(() => ({}))).error || `Database request failed (${response.status})`;
    if (response.status === 401 && path !== '/auth/login') clearSession('TOKEN_EXPIRED');
    throw new Error(message);
  }
  // A successful DELETE may deliberately return 204 without a response body.
  // Calling response.json() in that case throws after the record has already
  // been deleted, leaving the UI stuck on the confirmation dialog.
  if (response.status === 204) return null;
  return response.json();
}

class Query {
  private action = 'select'; private payload: any; private filters: Filter = {}; private sort?: string; private ascending = true; private rowMode?: 'single' | 'maybe'; private max?: number;
  private orFilter?: string;
  private readonly table: string;
  constructor(table: string) { this.table = table; }
  select(_columns = '*') { return this; }
  insert(rows: any[]) { this.action = 'insert'; this.payload = rows; return this; }
  update(row: any) { this.action = 'update'; this.payload = row; return this; }
  delete() { this.action = 'delete'; return this; }
  upsert(rows: any[], options: { onConflict: string }) { this.action = 'upsert'; this.payload = { rows, onConflict: options.onConflict }; return this; }
  eq(key: string, value: unknown) { this.filters[key] = value; return this; }
  in(key: string, values: unknown[]) { this.filters[key] = values; return this; }
  or(filter: string) { this.orFilter = filter; return this; }
  order(column: string, options?: { ascending?: boolean }) { this.sort = column; this.ascending = options?.ascending !== false; return this; }
  limit(count: number) { this.max = count; return this; }
  single() { this.rowMode = 'single'; return this; }
  maybeSingle() { this.rowMode = 'maybe'; return this; }
  then<TResult1 = Response, TResult2 = never>(onfulfilled?: ((value: Response) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null) { return this.run().then(onfulfilled, onrejected); }
  private async run(): Promise<Response> {
    try {
      let data: any;
      if (this.action === 'select') data = await request(`/data/${this.table}?filters=${encodeURIComponent(JSON.stringify(this.filters))}${this.sort ? `&order=${this.sort}&ascending=${this.ascending}` : ''}${this.max ? `&limit=${this.max}` : ''}`);
      else if (this.action === 'insert') data = await request(`/data/${this.table}`, { method: 'POST', body: JSON.stringify({ rows: this.payload }) });
      else if (this.action === 'update') data = await request(`/data/${this.table}`, { method: 'PATCH', body: JSON.stringify({ row: this.payload, filters: this.filters }) });
      else if (this.action === 'delete') data = await request(`/data/${this.table}`, { method: 'DELETE', body: JSON.stringify({ filters: this.filters, or: this.orFilter }) });
      else data = await request(`/data/${this.table}/upsert`, { method: 'POST', body: JSON.stringify(this.payload) });
      return { data: this.rowMode ? (data[0] ?? null) : data, error: null };
    } catch (error) { return { data: null, error: error as Error }; }
  }
}

export const localDb = {
  from: (table: string) => new Query(table),
  auth: {
    async signInWithPassword({ email, password, remember = false }: { email: string; password: string; remember?: boolean }) { try { const response = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); const session: Session = { ...response, expires_at: tokenExpiry(response.access_token) ?? undefined }; if (!session.expires_at) throw new Error('Authentication server returned an invalid session.'); (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session)); (remember ? sessionStorage : localStorage).removeItem(SESSION_KEY); listeners.forEach(l => l('SIGNED_IN', session)); return { data: { session, user: session.user }, error: null }; } catch (error) { return { data: { session: null, user: null }, error: error as Error }; } },
    async signOut() { clearSession(); return { error: null }; },
    async getSession() { return { data: { session: getSession() } }; },
    onAuthStateChange(listener: Listener) { listeners.add(listener); return { data: { subscription: { unsubscribe: () => { listeners.delete(listener); } } } }; },
  },
  admin: {
    listUsers: () => request('/admin/users'),
    createUser: (body: unknown) => request('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
    updateUser: (id: string, body: unknown) => request(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    deleteUser: (id: string) => request(`/admin/users/${id}`, { method: 'DELETE' }),
  },
  accounting: {
    postJournalVoucher: (body: unknown) => request('/accounting/journal-vouchers', { method: 'POST', body: JSON.stringify(body) }),
  },
  invoices: {
    deleteSafely: async (id: string) => { await request(`/invoices/${id}`, { method: 'DELETE' }); },
    getDeleteEligibility: (id: string) => request(`/invoices/${id}/delete-eligibility`),
    cancel: (id: string, reason: string) => request(`/invoices/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  },
};
