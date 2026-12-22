import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';

const { Pool } = pg;
const app = express();
const port = Number(process.env.API_PORT || 3001);
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/aslenix_finance' });
const jwtSecret = process.env.JWT_SECRET || 'change-this-local-development-secret';
const tables = new Set(['profiles', 'company_settings', 'customers', 'products', 'invoices', 'invoice_items', 'payments', 'expenses', 'employees', 'payroll_records', 'credit_notes', 'chart_of_accounts', 'journal_entries', 'journal_entry_lines', 'tds_records', 'audit_logs']);
const roles = new Set(['super_admin', 'admin', 'finance_manager', 'accountant', 'payroll_manager', 'billing_staff', 'viewer']);

app.use(cors());
app.use(express.json({ limit: '2mb' }));

const fail = (res, error, status = 400) => res.status(status).json({ error: error instanceof Error ? error.message : error });
const auth = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return fail(res, 'Authentication is required', 401);
    const claims = jwt.verify(token, jwtSecret);
    const { rows } = await pool.query('SELECT id, email, full_name, role, is_active, access_revoked FROM profiles WHERE id = $1', [claims.sub]);
    const user = rows[0];
    if (!user || !user.is_active || user.access_revoked) return fail(res, 'Your account is not active', 403);
    req.user = user; next();
  } catch { return fail(res, 'Your session is invalid or expired', 401); }
};
const requireSuperAdmin = [auth, (req, res, next) => req.user.role === 'super_admin' ? next() : fail(res, 'Super Admin access is required', 403)];
const publicProfile = ({ password_hash, ...profile }) => profile;
const lastActiveSuperAdmin = async (id) => (await pool.query("SELECT count(*)::int AS count FROM profiles WHERE role = 'super_admin' AND is_active = true AND access_revoked = false AND id <> $1", [id])).rows[0].count === 0;
const validTable = (table) => tables.has(table);
const where = (filters = {}, start = 1) => {
  const parts = [], values = []; let index = start;
  for (const [column, value] of Object.entries(filters)) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(column)) throw new Error('Invalid filter column');
    if (Array.isArray(value)) { parts.push(`"${column}" = ANY($${index++})`); values.push(value); }
    else { parts.push(`"${column}" = $${index++}`); values.push(value); }
  }
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', values, next: index };
};
const enrich = async (table, rows) => {
  if (!rows.length) return rows;
  if (table === 'payments') {
    const customerIds = rows.map(r => r.customer_id).filter(Boolean), invoiceIds = rows.map(r => r.invoice_id).filter(Boolean);
    const [customers, invoices] = await Promise.all([
      customerIds.length ? pool.query('SELECT id,name,pan_number FROM customers WHERE id = ANY($1)', [customerIds]) : { rows: [] },
      invoiceIds.length ? pool.query('SELECT id,invoice_no FROM invoices WHERE id = ANY($1)', [invoiceIds]) : { rows: [] },
    ]);
    const cm = new Map(customers.rows.map(r => [r.id, r])), im = new Map(invoices.rows.map(r => [r.id, r]));
    return rows.map(r => ({ ...r, customers: cm.get(r.customer_id) ?? null, invoices: im.get(r.invoice_id) ?? null }));
  }
  if (table === 'invoices') {
    const ids = rows.map(r => r.id), customerIds = rows.map(r => r.customer_id).filter(Boolean);
    const [items, customers] = await Promise.all([
      pool.query('SELECT * FROM invoice_items WHERE invoice_id = ANY($1)', [ids]),
      customerIds.length ? pool.query('SELECT * FROM customers WHERE id = ANY($1)', [customerIds]) : { rows: [] },
    ]);
    const im = new Map(); items.rows.forEach(item => im.set(item.invoice_id, [...(im.get(item.invoice_id) || []), item]));
    const cm = new Map(customers.rows.map(c => [c.id, c]));
    return rows.map(r => ({ ...r, invoice_items: im.get(r.id) || [], customers: cm.get(r.customer_id) ?? null }));
  }
  if (table === 'journal_entries') {
    const ids = rows.map(r => r.id); const lines = await pool.query('SELECT l.*, a.code AS account_code, a.name AS account_name FROM journal_entry_lines l LEFT JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = ANY($1)', [ids]);
    const lm = new Map(); lines.rows.forEach(line => lm.set(line.entry_id, [...(lm.get(line.entry_id) || []), line]));
    return rows.map(r => ({ ...r, journal_entry_lines: lm.get(r.id) || [] }));
  }
  return rows;
};

app.get('/api/health', async (_req, res) => { try { await pool.query('SELECT 1'); res.json({ ok: true }); } catch (e) { fail(res, e, 503); } });
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await pool.query('SELECT id, email, full_name, role, password_hash, is_active, access_revoked FROM profiles WHERE email = $1', [email?.trim().toLowerCase()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password || '', user.password_hash))) return fail(res, 'Invalid email or password', 401);
    if (!user.is_active || user.access_revoked) return fail(res, 'This account has been deactivated. Contact a Super Admin.', 403);
    const publicUser = { id: user.id, email: user.email, user_metadata: { full_name: user.full_name, role: user.role } };
    res.json({ user: publicUser, access_token: jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: '8h' }) });
  } catch (e) { fail(res, e, 500); }
});

app.post('/api/accounting/journal-vouchers', auth, async (req, res) => {
  const client = await pool.connect();
  try {
    const { entry_no, entry_date, entry_date_bs, reference_no, description, lines } = req.body;
    if (!entry_no || !entry_date || !description?.trim() || !Array.isArray(lines) || lines.length < 2) return fail(res, 'A voucher requires a date, narration, and at least two lines');
    const normalized = lines.map(line => ({ ...line, debit: Number(line.debit) || 0, credit: Number(line.credit) || 0 }));
    if (normalized.some(line => !line.accountCode || line.debit < 0 || line.credit < 0 || (line.debit > 0 && line.credit > 0) || (line.debit === 0 && line.credit === 0))) return fail(res, 'Each line needs one valid debit or credit and an account');
    const debit = normalized.reduce((sum, line) => sum + line.debit, 0); const credit = normalized.reduce((sum, line) => sum + line.credit, 0);
    if (Math.round(debit * 100) !== Math.round(credit * 100) || debit <= 0) return fail(res, 'Voucher debits and credits must balance');
    await client.query('BEGIN');
    const accountCodes = normalized.map(line => line.accountCode); const accounts = (await client.query('SELECT id,code FROM chart_of_accounts WHERE code = ANY($1) AND is_active = true', [accountCodes])).rows;
    const accountIds = new Map(accounts.map(account => [account.code, account.id]));
    if (accountIds.size !== new Set(accountCodes).size) throw new Error('One or more selected accounts are missing or inactive');
    const entry = (await client.query('INSERT INTO journal_entries (entry_no,entry_date,entry_date_bs,reference_no,description,total_debit,total_credit,is_balanced,status,source,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10) RETURNING *', [entry_no, entry_date, entry_date_bs || null, reference_no || null, description.trim(), debit, credit, 'Posted', 'Manual', req.user.email])).rows[0];
    for (const line of normalized) await client.query('INSERT INTO journal_entry_lines (entry_id,account_id,description,debit,credit) VALUES ($1,$2,$3,$4,$5)', [entry.id, accountIds.get(line.accountCode), line.description || null, line.debit, line.credit]);
    await client.query('COMMIT'); res.status(201).json((await enrich('journal_entries', [entry]))[0]);
  } catch (e) { await client.query('ROLLBACK'); fail(res, e.code === '23505' ? 'A voucher with this reference already exists' : e, e.code === '23505' ? 409 : 400); } finally { client.release(); }
});

app.get('/api/admin/users', ...requireSuperAdmin, async (_req, res) => {
  try { res.json((await pool.query('SELECT id,email,full_name,role,is_active,access_revoked,created_at,updated_at FROM profiles ORDER BY created_at DESC')).rows); } catch (e) { fail(res, e, 500); }
});
app.post('/api/admin/users', ...requireSuperAdmin, async (req, res) => {
  try {
    const { full_name, email, password, role = 'viewer', is_active = true } = req.body;
    if (!full_name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || typeof password !== 'string' || password.length < 10 || !roles.has(role)) return fail(res, 'Enter a name, valid email, permitted role, and a password of at least 10 characters');
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query('INSERT INTO profiles (full_name,email,password_hash,role,is_active,access_revoked) VALUES ($1,$2,$3,$4,$5,false) RETURNING id,email,full_name,role,is_active,access_revoked,created_at,updated_at', [full_name.trim(), email.trim().toLowerCase(), hash, role, Boolean(is_active)]);
    res.status(201).json(rows[0]);
  } catch (e) { fail(res, e.code === '23505' ? 'A user with this email already exists' : e, e.code === '23505' ? 409 : 500); }
});
app.patch('/api/admin/users/:id', ...requireSuperAdmin, async (req, res) => {
  try {
    const id = req.params.id; const target = (await pool.query('SELECT * FROM profiles WHERE id=$1', [id])).rows[0];
    if (!target) return fail(res, 'User not found', 404);
    const { full_name, email, role, is_active, access_revoked, password } = req.body;
    if (id === req.user.id && (role && role !== 'super_admin' || is_active === false || access_revoked === true)) return fail(res, 'You cannot remove or reduce your own Super Admin access', 400);
    if (target.role === 'super_admin' && (role && role !== 'super_admin' || is_active === false || access_revoked === true) && await lastActiveSuperAdmin(id)) return fail(res, 'The last active Super Admin cannot be changed, revoked, or deactivated', 400);
    if (role && !roles.has(role)) return fail(res, 'Invalid role');
    if (password !== undefined && (typeof password !== 'string' || password.length < 10)) return fail(res, 'Password must be at least 10 characters');
    const values = [full_name?.trim() ?? target.full_name, email?.trim().toLowerCase() ?? target.email, role ?? target.role, is_active ?? target.is_active, access_revoked ?? target.access_revoked, password !== undefined ? await bcrypt.hash(password, 12) : target.password_hash, id];
    const { rows } = await pool.query('UPDATE profiles SET full_name=$1,email=$2,role=$3,is_active=$4,access_revoked=$5,password_hash=$6,updated_at=NOW() WHERE id=$7 RETURNING id,email,full_name,role,is_active,access_revoked,created_at,updated_at', values);
    res.json(rows[0]);
  } catch (e) { fail(res, e.code === '23505' ? 'A user with this email already exists' : e, e.code === '23505' ? 409 : 500); }
});
app.delete('/api/admin/users/:id', ...requireSuperAdmin, async (req, res) => {
  try { const target = (await pool.query('SELECT * FROM profiles WHERE id=$1', [req.params.id])).rows[0]; if (!target) return fail(res, 'User not found', 404); if (target.id === req.user.id) return fail(res, 'You cannot delete your own account', 400); if (target.role === 'super_admin' && await lastActiveSuperAdmin(target.id)) return fail(res, 'The last active Super Admin cannot be deleted', 400); await pool.query('DELETE FROM profiles WHERE id=$1', [target.id]); res.status(204).end(); } catch (e) { fail(res, e, 500); }
});

app.get('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const filters = req.query.filters ? JSON.parse(req.query.filters) : {};
    const { sql, values } = where(filters); const order = /^[a-z_][a-z0-9_]*$/i.test(req.query.order || '') ? ` ORDER BY "${req.query.order}" ${req.query.ascending === 'false' ? 'DESC' : 'ASC'}` : '';
    const limit = Number(req.query.limit); const query = `SELECT * FROM "${table}"${sql}${order}${Number.isSafeInteger(limit) && limit > 0 ? ` LIMIT ${limit}` : ''}`;
    res.json(await enrich(table, (await pool.query(query, values)).rows));
  } catch (e) { fail(res, e, 500); }
});
app.post('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body.rows]; if (!rows.length) return res.json([]);
    const result = [];
    for (const row of rows) { const keys = Object.keys(row); if (!keys.length) continue; const cols = keys.map(k => `"${k}"`).join(','); const params = keys.map((_, i) => `$${i + 1}`).join(','); result.push((await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${params}) RETURNING *`, keys.map(k => row[k]))).rows[0]); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
app.patch('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const row = req.body.row || {}, filters = req.body.filters || {}; const keys = Object.keys(row); if (!keys.length) return res.json([]);
    const set = keys.map((k, i) => `"${k}" = $${i + 1}`).join(', '), clause = where(filters, keys.length + 1);
    res.json(await enrich(table, (await pool.query(`UPDATE "${table}" SET ${set}${clause.sql} RETURNING *`, [...keys.map(k => row[k]), ...clause.values])).rows));
  } catch (e) { fail(res, e, 500); }
});
app.delete('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const clause = where(req.body.filters || {}); const values = [...clause.values]; let sql = clause.sql;
    if (req.body.or) {
      const parts = String(req.body.or).split(',').map(item => item.match(/^([a-z_][a-z0-9_]*)\.eq\.(.+)$/i)).filter(Boolean);
      if (!parts.length) return fail(res, 'Invalid OR filter');
      const orSql = parts.map(match => { values.push(match[2]); return `"${match[1]}" = $${values.length}`; }).join(' OR ');
      sql += `${sql ? ' AND' : ' WHERE'} (${orSql})`;
    }
    res.json((await pool.query(`DELETE FROM "${table}"${sql} RETURNING *`, values)).rows);
  } catch (e) { fail(res, e, 500); }
});
app.post('/api/data/:table/upsert', async (req, res) => {
  try {
    const { table } = req.params; const conflict = req.body.onConflict; if (!validTable(table) || table === 'profiles' || !/^[a-z_][a-z0-9_]*$/i.test(conflict || '')) return fail(res, 'Invalid upsert');
    const rows = req.body.rows || [], result = [];
    for (const row of rows) { const keys = Object.keys(row); const cols = keys.map(k => `"${k}"`).join(','); const vals = keys.map((_, i) => `$${i + 1}`).join(','); const updates = keys.filter(k => k !== conflict).map(k => `"${k}" = EXCLUDED."${k}"`).join(','); result.push((await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${vals}) ON CONFLICT ("${conflict}") DO UPDATE SET ${updates} RETURNING *`, keys.map(k => row[k]))).rows[0]); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
app.listen(port, () => console.log(`Local PostgreSQL API listening on http://localhost:${port}`));
