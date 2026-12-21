type Filter = Record<string, unknown>;
type Response = { data: any; error: Error | null };
const API = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

async function request(path: string, init?: RequestInit): Promise<any> {
  const session = getSession(); const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json'); if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
  const response = await fetch(`${API}${path}`, { ...init, headers });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `Database request failed (${response.status})`);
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

type Listener = (event: string, session: any) => void;
const listeners = new Set<Listener>();
const getSession = () => { try { return JSON.parse(localStorage.getItem('aslenix_local_session') || sessionStorage.getItem('aslenix_local_session') || 'null'); } catch { return null; } };
export const localDb = {
  from: (table: string) => new Query(table),
  auth: {
    async signInWithPassword({ email, password, remember = false }: { email: string; password: string; remember?: boolean }) { try { const session = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); (remember ? localStorage : sessionStorage).setItem('aslenix_local_session', JSON.stringify(session)); (remember ? sessionStorage : localStorage).removeItem('aslenix_local_session'); listeners.forEach(l => l('SIGNED_IN', session)); return { data: { session, user: session.user }, error: null }; } catch (error) { return { data: { session: null, user: null }, error: error as Error }; } },
    async signOut() { localStorage.removeItem('aslenix_local_session'); sessionStorage.removeItem('aslenix_local_session'); listeners.forEach(l => l('SIGNED_OUT', null)); return { error: null }; },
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
};
