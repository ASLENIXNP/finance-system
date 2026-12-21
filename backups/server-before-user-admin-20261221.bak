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

app.use(cors());
app.use(express.json({ limit: '2mb' }));

const fail = (res, error, status = 400) => res.status(status).json({ error: error instanceof Error ? error.message : error });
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
    const ids = rows.map(r => r.id); const lines = await pool.query('SELECT * FROM journal_entry_lines WHERE entry_id = ANY($1)', [ids]);
    const lm = new Map(); lines.rows.forEach(line => lm.set(line.entry_id, [...(lm.get(line.entry_id) || []), line]));
    return rows.map(r => ({ ...r, journal_entry_lines: lm.get(r.id) || [] }));
  }
  return rows;
};

app.get('/api/health', async (_req, res) => { try { await pool.query('SELECT 1'); res.json({ ok: true }); } catch (e) { fail(res, e, 503); } });
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await pool.query('SELECT id, email, full_name, role, password_hash FROM profiles WHERE email = $1', [email?.trim().toLowerCase()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password || '', user.password_hash))) return fail(res, 'Invalid email or password', 401);
    const publicUser = { id: user.id, email: user.email, user_metadata: { full_name: user.full_name, role: user.role } };
    res.json({ user: publicUser, access_token: jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: '8h' }) });
  } catch (e) { fail(res, e, 500); }
});

app.get('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table)) return fail(res, 'Unknown table', 404);
    const filters = req.query.filters ? JSON.parse(req.query.filters) : {};
    const { sql, values } = where(filters); const order = /^[a-z_][a-z0-9_]*$/i.test(req.query.order || '') ? ` ORDER BY "${req.query.order}" ${req.query.ascending === 'false' ? 'DESC' : 'ASC'}` : '';
    const limit = Number(req.query.limit); const query = `SELECT * FROM "${table}"${sql}${order}${Number.isSafeInteger(limit) && limit > 0 ? ` LIMIT ${limit}` : ''}`;
    res.json(await enrich(table, (await pool.query(query, values)).rows));
  } catch (e) { fail(res, e, 500); }
});
app.post('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table)) return fail(res, 'Unknown table', 404);
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body.rows]; if (!rows.length) return res.json([]);
    const result = [];
    for (const row of rows) { const keys = Object.keys(row); if (!keys.length) continue; const cols = keys.map(k => `"${k}"`).join(','); const params = keys.map((_, i) => `$${i + 1}`).join(','); result.push((await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${params}) RETURNING *`, keys.map(k => row[k]))).rows[0]); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
app.patch('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table)) return fail(res, 'Unknown table', 404);
    const row = req.body.row || {}, filters = req.body.filters || {}; const keys = Object.keys(row); if (!keys.length) return res.json([]);
    const set = keys.map((k, i) => `"${k}" = $${i + 1}`).join(', '), clause = where(filters, keys.length + 1);
    res.json(await enrich(table, (await pool.query(`UPDATE "${table}" SET ${set}${clause.sql} RETURNING *`, [...keys.map(k => row[k]), ...clause.values])).rows));
  } catch (e) { fail(res, e, 500); }
});
app.delete('/api/data/:table', async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table)) return fail(res, 'Unknown table', 404);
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
    const { table } = req.params; const conflict = req.body.onConflict; if (!validTable(table) || !/^[a-z_][a-z0-9_]*$/i.test(conflict || '')) return fail(res, 'Invalid upsert');
    const rows = req.body.rows || [], result = [];
    for (const row of rows) { const keys = Object.keys(row); const cols = keys.map(k => `"${k}"`).join(','); const vals = keys.map((_, i) => `$${i + 1}`).join(','); const updates = keys.filter(k => k !== conflict).map(k => `"${k}" = EXCLUDED."${k}"`).join(','); result.push((await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${vals}) ON CONFLICT ("${conflict}") DO UPDATE SET ${updates} RETURNING *`, keys.map(k => row[k]))).rows[0]); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
app.listen(port, () => console.log(`Local PostgreSQL API listening on http://localhost:${port}`));
