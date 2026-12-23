import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import path from 'node:path';

const { Pool } = pg;
const app = express();
const production = process.env.NODE_ENV === 'production';
const stagingOnly = process.env.FINANCE_STAGING_ONLY === '1';
if (production && (!stagingOnly || !process.env.DATABASE_URL || !process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 48 || process.env.JWT_SECRET === 'change-this-local-development-secret')) {
  throw new Error('Hosted test deployment requires FINANCE_STAGING_ONLY=1, DATABASE_URL and a strong JWT_SECRET.');
}
const port = process.env.PORT ? (/^\d+$/.test(process.env.PORT) ? Number(process.env.PORT) : process.env.PORT) : Number(process.env.API_PORT || 3001);
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/aslenix_finance' });
const jwtSecret = process.env.JWT_SECRET || 'change-this-local-development-secret';
const tables = new Set(['profiles', 'company_settings', 'customers', 'products', 'invoices', 'invoice_items', 'payments', 'expenses', 'employees', 'payroll_records', 'credit_notes', 'chart_of_accounts', 'journal_entries', 'journal_entry_lines', 'tds_records', 'audit_logs']);
const roles = new Set(['super_admin', 'admin', 'finance_manager', 'accountant', 'payroll_manager', 'billing_staff', 'viewer']);

app.disable('x-powered-by');
if (!production) app.use(cors());
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '2mb' }));

const fail = (res, error, status = 400) => {
  // Expected validation and authorization messages are safe to show. Never
  // expose database driver errors, SQL details, or stack traces to clients.
  if (error instanceof Error) {
    console.error(`API ${status} error:`, error);
    return res.status(status).json({ error: status >= 500 ? 'The requested operation could not be completed. Please try again shortly.' : 'Please review the information and try again.' });
  }
  return res.status(status).json({ error: String(error) });
};
const auth = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return fail(res, 'Authentication is required', 401);
    const claims = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    const { rows } = await pool.query('SELECT id, email, full_name, role, is_active, access_revoked, session_version FROM profiles WHERE id = $1', [claims.sub]);
    const user = rows[0];
    if (!user || !user.is_active || user.access_revoked) return fail(res, 'Your account is not active', 403);
    if (stagingOnly && user.role !== 'super_admin') return fail(res, 'This hosted test is restricted to Super Admin.', 403);
    if (claims.sessionVersion !== user.session_version) return fail(res, 'Your session is no longer valid. Please sign in again.', 401);
    req.user = user; next();
  } catch (error) {
    // Only JWT verification failures are authentication failures.  A database
    // schema/connectivity failure must never be misreported as an expired
    // session (which previously sent valid users on a needless re-login loop).
    if (error?.name === 'TokenExpiredError') return fail(res, 'Your session has expired. Please sign in again.', 401);
    if (error?.name === 'JsonWebTokenError' || error?.name === 'NotBeforeError') return fail(res, 'Your session is invalid. Please sign in again.', 401);
    console.error('Session validation failed:', error);
    return fail(res, 'Unable to validate your session. Please try again shortly.', 500);
  }
};
const requireSuperAdmin = [auth, (req, res, next) => req.user.role === 'super_admin' ? next() : fail(res, 'Super Admin access is required', 403)];
const publicProfile = ({ password_hash, ...profile }) => profile;
const lastActiveSuperAdmin = async (id) => (await pool.query("SELECT count(*)::int AS count FROM profiles WHERE role = 'super_admin' AND is_active = true AND access_revoked = false AND id <> $1", [id])).rows[0].count === 0;
const validTable = (table) => tables.has(table);
const checkedKeys = (row) => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid record');
  const keys = Object.keys(row);
  if (keys.some(key => !/^[a-z_][a-z0-9_]*$/i.test(key))) throw new Error('Invalid column name');
  return keys;
};
const withId = (row) => {
  checkedKeys(row);
  return { ...row, id: row.id ?? randomUUID() };
};
const invoiceRelationships = async (client, invoice) => {
  const [payments, credits, journals] = await Promise.all([
    client.query('SELECT count(*)::int AS count FROM payments WHERE invoice_id = $1', [invoice.id]),
    // Earlier clients created credit notes without invoice_id. Match their
    // canonical CN-<invoice_no> reference too, so legacy cancellations can
    // never become deletable merely because of the missing foreign key.
    client.query('SELECT count(*)::int AS count FROM credit_notes WHERE invoice_id = $1 OR credit_note_no = $2', [invoice.id, `CN-${invoice.invoice_no}`]),
    client.query(`SELECT j.id,j.entry_no,j.source,j.status,count(l.id)::int AS line_count,count(l.account_id)::int AS accounted_line_count,
      coalesce(sum(l.debit),0)::numeric AS debit,coalesce(sum(l.credit),0)::numeric AS credit
      FROM journal_entries j LEFT JOIN journal_entry_lines l ON l.entry_id=j.id
      WHERE j.reference_no=$1 GROUP BY j.id`, [invoice.invoice_no]),
  ]);
  const journalRows = journals.rows;
  const posted = journalRows.filter(row => row.status === 'Posted');
  // A header with no accounting lines was produced by an earlier UI-only
  // posting implementation. It is not a posted accounting entry and may be
  // removed with an unposted/draft invoice.
  const validPosted = posted.filter(row => row.line_count > 0 && row.accounted_line_count === row.line_count && Number(row.debit) === Number(row.credit) && Number(row.debit) > 0);
  const invalidPosted = posted.filter(row => !validPosted.includes(row));
  return {
    paymentCount: payments.rows[0].count,
    creditCount: credits.rows[0].count,
    journalRows,
    validPosted,
    invalidPosted,
    hasRecordedPayment: Number(invoice.amount_paid) > 0 || payments.rows[0].count > 0,
  };
};
const validatePayrollAttendance = (row) => {
  if (row.late_arrivals !== undefined && (!Number.isInteger(Number(row.late_arrivals)) || Number(row.late_arrivals) < 0)) {
    throw new Error('Late arrivals must be a non-negative whole number');
  }
  const fields = ['total_working_days', 'present_days', 'absent_days'];
  // Partial updates such as a payment-status change do not carry attendance.
  if (!fields.every(field => row[field] !== undefined)) return;
  const [workingDays, presentDays, absentDays] = fields.map(field => Number(row[field]));
  if (!Number.isFinite(workingDays) || workingDays <= 0 || !Number.isFinite(presentDays) || presentDays < 0 || !Number.isFinite(absentDays) || absentDays < 0) {
    throw new Error('Working, present, and absent days must be valid non-negative numbers');
  }
  if (presentDays > workingDays || presentDays + absentDays > workingDays) {
    throw new Error('Present days plus absent days cannot exceed working days');
  }
};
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
    const { rows } = await pool.query('SELECT id, email, full_name, role, password_hash, is_active, access_revoked, session_version FROM profiles WHERE email = $1', [email?.trim().toLowerCase()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password || '', user.password_hash))) return fail(res, 'Invalid email or password', 401);
    if (!user.is_active || user.access_revoked) return fail(res, 'This account has been deactivated. Contact a Super Admin.', 403);
    if (stagingOnly && user.role !== 'super_admin') return fail(res, 'This hosted test is restricted to Super Admin.', 403);
    const publicUser = { id: user.id, email: user.email, user_metadata: { full_name: user.full_name, role: user.role } };
    res.json({ user: publicUser, access_token: jwt.sign({ sub: user.id, sessionVersion: user.session_version }, jwtSecret, { expiresIn: '8h' }) });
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
    const entry = (await client.query('INSERT INTO journal_entries (entry_no,entry_date,entry_date_bs,reference_no,description,total_debit,total_credit,is_balanced,status,source,created_by,id) VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11) RETURNING *', [entry_no, entry_date, entry_date_bs || null, reference_no || null, description.trim(), debit, credit, 'Posted', 'Manual', req.user.email, randomUUID()])).rows[0];
    for (const line of normalized) await client.query('INSERT INTO journal_entry_lines (entry_id,account_id,description,debit,credit,id) VALUES ($1,$2,$3,$4,$5,$6)', [entry.id, accountIds.get(line.accountCode), line.description || null, line.debit, line.credit, randomUUID()]);
    await client.query('COMMIT'); res.status(201).json((await enrich('journal_entries', [entry]))[0]);
  } catch (e) { await client.query('ROLLBACK'); fail(res, e.code === '23505' ? 'A voucher with this reference already exists' : e, e.code === '23505' ? 409 : 400); } finally { client.release(); }
});

app.delete('/api/invoices/:id', auth, async (req, res) => {
  const client = await pool.connect();
  try {
    if (!['super_admin', 'admin'].includes(req.user.role)) return fail(res, 'You are not authorized to permanently delete invoices', 403);
    const invoice = (await client.query('SELECT id,invoice_no,status FROM invoices WHERE id = $1', [req.params.id])).rows[0];
    if (!invoice) return fail(res, 'Invoice not found', 404);
    const relations = await invoiceRelationships(client, invoice);
    if (relations.hasRecordedPayment) return fail(res, 'Deletion is blocked because this invoice has recorded payment activity. Use the refund or payment-reversal workflow before cancelling it.', 409);
    if (relations.creditCount) return fail(res, 'Deletion is blocked because this invoice has an issued credit note. Preserve the credit-note audit trail.', 409);
    if (relations.validPosted.length) return fail(res, `Deletion is blocked because ${relations.validPosted.length} balanced posted accounting entr${relations.validPosted.length === 1 ? 'y exists' : 'ies exist'}. Cancel the invoice to create a reversal.`, 409);
    await client.query('BEGIN');
    // Draft/unposted entries and legacy empty journal headers have no posted
    // financial effect. They are safe to remove with a deletable invoice.
    if (relations.journalRows.length) await client.query('DELETE FROM journal_entries WHERE reference_no = $1', [invoice.invoice_no]);
    await client.query('DELETE FROM invoices WHERE id = $1', [invoice.id]);
    await client.query('INSERT INTO audit_logs (table_name,record_id,action,performed_by,details,id) VALUES ($1,$2,$3,$4,$5,$6)', ['invoices', invoice.id, 'DELETE', req.user.email, { invoice_no: invoice.invoice_no, status: invoice.status }, randomUUID()]);
    await client.query('COMMIT'); res.status(204).end();
  } catch (e) { await client.query('ROLLBACK'); fail(res, e, 500); } finally { client.release(); }
});

app.get('/api/invoices/:id/delete-eligibility', auth, async (req, res) => {
  try {
    const invoice = (await pool.query('SELECT id,invoice_no,status,amount_paid,balance_due FROM invoices WHERE id=$1', [req.params.id])).rows[0];
    if (!invoice) return fail(res, 'Invoice not found', 404);
    const relations = await invoiceRelationships(pool, invoice);
    const reasons = [];
    if (relations.hasRecordedPayment) reasons.push('Payment activity is recorded. Refund or reverse the payment before cancellation.');
    if (relations.creditCount) reasons.push('An issued credit note is linked to this invoice.');
    if (relations.validPosted.length) reasons.push(`${relations.validPosted.length} balanced posted accounting entr${relations.validPosted.length === 1 ? 'y is' : 'ies are'} linked to this invoice.`);
    res.json({ can_delete: reasons.length === 0, reasons, payment_count: relations.paymentCount, credit_note_count: relations.creditCount, posted_journal_count: relations.validPosted.length, legacy_empty_journal_count: relations.invalidPosted.length, recommended_action: reasons.length ? (relations.hasRecordedPayment || relations.creditCount ? 'refund_or_reverse_payment' : 'cancel_and_reverse') : 'delete' });
  } catch (e) { fail(res, e, 500); }
});

app.post('/api/invoices/:id/cancel', auth, async (req, res) => {
  const client = await pool.connect();
  try {
    if (!['super_admin', 'admin'].includes(req.user.role)) return fail(res, 'You are not authorized to cancel invoices', 403);
    const reason = String(req.body.reason || '').trim();
    if (!reason) return fail(res, 'A cancellation reason is required', 400);
    const invoice = (await client.query('SELECT * FROM invoices WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!invoice) return fail(res, 'Invoice not found', 404);
    if (invoice.status === 'Cancelled') return fail(res, 'This invoice is already cancelled', 409);
    const relations = await invoiceRelationships(client, invoice);
    if (relations.hasRecordedPayment) return fail(res, 'This invoice has payment activity. Record a refund or payment reversal before cancellation.', 409);
    if (relations.creditCount) return fail(res, 'This invoice already has an issued credit note.', 409);
    const manualPosted = relations.validPosted.filter(row => row.source !== 'Invoice');
    if (manualPosted.length) return fail(res, 'A manual posted journal references this invoice. Reverse that manual journal before cancellation.', 409);
    await client.query('BEGIN');
    for (const entry of relations.validPosted) {
      const reversal = (await client.query(`INSERT INTO journal_entries (entry_no,entry_date,reference_no,description,total_debit,total_credit,is_balanced,status,source,created_by,id)
        SELECT $1,CURRENT_DATE,reference_no,$2,total_credit,total_debit,true,'Posted','Invoice Reversal',$3,$5 FROM journal_entries WHERE id=$4 RETURNING *`, [`RV-${entry.entry_no}`, `Reversal of ${entry.entry_no}: ${reason}`, req.user.email, entry.id, randomUUID()])).rows[0];
      const lines = (await client.query('SELECT account_id,description,debit,credit FROM journal_entry_lines WHERE entry_id=$1', [entry.id])).rows;
      for (const line of lines) await client.query('INSERT INTO journal_entry_lines (entry_id,account_id,description,debit,credit,id) VALUES ($1,$2,$3,$4,$5,$6)', [reversal.id, line.account_id, `Reversal: ${line.description || ''}`, line.credit, line.debit, randomUUID()]);
      await client.query("UPDATE journal_entries SET status='Reversed' WHERE id=$1", [entry.id]);
    }
    if (relations.invalidPosted.length) await client.query('DELETE FROM journal_entries WHERE reference_no=$1 AND status=$2', [invoice.invoice_no, 'Posted']);
    const credit = (await client.query(`INSERT INTO credit_notes (credit_note_no,invoice_id,customer_id,date,reason,taxable_amount,tax_amount,total_amount,status,id)
      VALUES ($1,$2,$3,CURRENT_DATE,$4,$5,$6,$7,'Issued',$8) RETURNING *`, [`CN-${invoice.invoice_no}`, invoice.id, invoice.customer_id, reason, invoice.taxable_amount, invoice.total_tax, invoice.grand_total, randomUUID()])).rows[0];
    const updated = (await client.query("UPDATE invoices SET status='Cancelled', balance_due=0, cancellation_reason=$1 WHERE id=$2 RETURNING *", [reason, invoice.id])).rows[0];
    await client.query('INSERT INTO audit_logs (table_name,record_id,action,performed_by,details,id) VALUES ($1,$2,$3,$4,$5,$6)', ['invoices', invoice.id, 'CANCEL', req.user.email, { invoice_no: invoice.invoice_no, reason, credit_note_no: credit.credit_note_no }, randomUUID()]);
    await client.query('COMMIT'); res.json({ invoice: updated, credit_note: credit });
  } catch (e) { await client.query('ROLLBACK'); fail(res, e, 500); } finally { client.release(); }
});

app.get('/api/admin/users', ...requireSuperAdmin, async (_req, res) => {
  try { res.json((await pool.query('SELECT id,email,full_name,role,is_active,access_revoked,created_at,updated_at FROM profiles ORDER BY created_at DESC')).rows); } catch (e) { fail(res, e, 500); }
});
app.post('/api/admin/users', ...requireSuperAdmin, async (req, res) => {
  try {
    const { full_name, email, password, role = 'viewer', is_active = true } = req.body;
    if (!full_name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || typeof password !== 'string' || password.length < 10 || !roles.has(role)) return fail(res, 'Enter a name, valid email, permitted role, and a password of at least 10 characters');
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query('INSERT INTO profiles (full_name,email,password_hash,role,is_active,access_revoked,id) VALUES ($1,$2,$3,$4,$5,false,$6) RETURNING id,email,full_name,role,is_active,access_revoked,created_at,updated_at', [full_name.trim(), email.trim().toLowerCase(), hash, role, Boolean(is_active), randomUUID()]);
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
    const values = [full_name?.trim() ?? target.full_name, email?.trim().toLowerCase() ?? target.email, role ?? target.role, is_active ?? target.is_active, access_revoked ?? target.access_revoked, password !== undefined ? await bcrypt.hash(password, 12) : target.password_hash, password !== undefined ? target.session_version + 1 : target.session_version, id];
    const { rows } = await pool.query('UPDATE profiles SET full_name=$1,email=$2,role=$3,is_active=$4,access_revoked=$5,password_hash=$6,session_version=$7,updated_at=NOW() WHERE id=$8 RETURNING id,email,full_name,role,is_active,access_revoked,created_at,updated_at', values);
    res.json(rows[0]);
  } catch (e) { fail(res, e.code === '23505' ? 'A user with this email already exists' : e, e.code === '23505' ? 409 : 500); }
});
app.delete('/api/admin/users/:id', ...requireSuperAdmin, async (req, res) => {
  try { const target = (await pool.query('SELECT * FROM profiles WHERE id=$1', [req.params.id])).rows[0]; if (!target) return fail(res, 'User not found', 404); if (target.id === req.user.id) return fail(res, 'You cannot delete your own account', 400); if (target.role === 'super_admin' && await lastActiveSuperAdmin(target.id)) return fail(res, 'The last active Super Admin cannot be deleted', 400); await pool.query('DELETE FROM profiles WHERE id=$1', [target.id]); res.status(204).end(); } catch (e) { fail(res, e, 500); }
});

// All data access, including reads and mutations, uses the same verified
// bearer session.  Authorization-sensitive deletes remain additionally role
// checked below.
app.get('/api/data/:table', auth, async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const filters = req.query.filters ? JSON.parse(req.query.filters) : {};
    const { sql, values } = where(filters); const order = /^[a-z_][a-z0-9_]*$/i.test(req.query.order || '') ? ` ORDER BY "${req.query.order}" ${req.query.ascending === 'false' ? 'DESC' : 'ASC'}` : '';
    const limit = Number(req.query.limit); const query = `SELECT * FROM "${table}"${sql}${order}${Number.isSafeInteger(limit) && limit > 0 ? ` LIMIT ${limit}` : ''}`;
    res.json(await enrich(table, (await pool.query(query, values)).rows));
  } catch (e) { fail(res, e, 500); }
});
app.post('/api/data/:table', auth, async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body.rows]; if (!rows.length) return res.json([]);
    const result = [];
    for (const input of rows) { const row = withId(input); if (table === 'payroll_records') validatePayrollAttendance(row); const keys = checkedKeys(row); if (!keys.length) continue; const cols = keys.map(k => `"${k}"`).join(','); const params = keys.map((_, i) => `$${i + 1}`).join(','); result.push((await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${params}) RETURNING *`, keys.map(k => row[k]))).rows[0]); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
app.patch('/api/data/:table', auth, async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    const row = req.body.row || {}, filters = req.body.filters || {}; if (table === 'payroll_records') validatePayrollAttendance(row); const keys = checkedKeys(row); if (!keys.length) return res.json([]);
    const set = keys.map((k, i) => `"${k}" = $${i + 1}`).join(', '), clause = where(filters, keys.length + 1);
    res.json(await enrich(table, (await pool.query(`UPDATE "${table}" SET ${set}${clause.sql} RETURNING *`, [...keys.map(k => row[k]), ...clause.values])).rows));
  } catch (e) { fail(res, e, 500); }
});
app.delete('/api/data/:table', auth, async (req, res) => {
  try {
    const { table } = req.params; if (!validTable(table) || table === 'profiles') return fail(res, 'Unknown table', 404);
    if (!['super_admin', 'admin'].includes(req.user.role)) return fail(res, 'You are not authorized to permanently delete records', 403);
    // Invoice deletion has its own guarded endpoint so it can check linked
    // payments, credit notes, and journal entries before removing anything.
    if (table === 'invoices') return fail(res, 'Use the invoice deletion workflow for this record.', 409);
    // System settings and audit history are intentionally not user-deletable.
    if (new Set(['company_settings', 'audit_logs']).has(table)) return fail(res, 'This system record cannot be permanently deleted.', 409);
    const clause = where(req.body.filters || {}); const values = [...clause.values]; let sql = clause.sql;
    if (req.body.or) {
      const parts = String(req.body.or).split(',').map(item => item.match(/^([a-z_][a-z0-9_]*)\.eq\.(.+)$/i)).filter(Boolean);
      if (!parts.length) return fail(res, 'Invalid OR filter');
      const orSql = parts.map(match => { values.push(match[2]); return `"${match[1]}" = $${values.length}`; }).join(' OR ');
      sql += `${sql ? ' AND' : ' WHERE'} (${orSql})`;
    }
    const deleted = (await pool.query(`DELETE FROM "${table}"${sql} RETURNING *`, values)).rows;
    for (const record of deleted) await pool.query('INSERT INTO audit_logs (table_name,record_id,action,performed_by,details,id) VALUES ($1,$2,$3,$4,$5,$6)', [table, String(record.id || ''), 'DELETE', req.user.email, { reference: record.customer_id || record.item_code || record.employee_code || null }, randomUUID()]);
    res.json(deleted);
  } catch (e) { fail(res, e, 500); }
});
app.post('/api/data/:table/upsert', auth, async (req, res) => {
  try {
    const { table } = req.params; const conflict = req.body.onConflict; if (!validTable(table) || table === 'profiles' || !/^[a-z_][a-z0-9_]*$/i.test(conflict || '')) return fail(res, 'Invalid upsert');
    const rows = req.body.rows || [], result = [];
    for (const input of rows) { const row = withId(input); if (table === 'payroll_records') validatePayrollAttendance(row); const keys = checkedKeys(row); const cols = keys.map(k => `"${k}"`).join(','); const vals = keys.map((_, i) => `$${i + 1}`).join(','); const updates = keys.filter(k => k !== conflict && k !== 'id').map(k => `"${k}" = EXCLUDED."${k}"`).join(','); const saved = (await pool.query(`INSERT INTO "${table}" (${cols}) VALUES (${vals}) ON CONFLICT ("${conflict}") DO ${updates ? `UPDATE SET ${updates}` : 'NOTHING'} RETURNING *`, keys.map(k => row[k]))).rows[0]; if (saved) result.push(saved); }
    res.json(await enrich(table, result));
  } catch (e) { fail(res, e, 500); }
});
// Serve the built React app on the same origin. API misses must not return HTML.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint' }));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexHtml = path.join(dist, 'index.html');
if (production && !existsSync(indexHtml)) throw new Error('Build the frontend with npm run build before starting the application.');
if (existsSync(indexHtml)) {
  app.use(express.static(dist, { index: false, dotfiles: 'deny' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (path.extname(req.path) || !req.accepts('html')) return next();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}
app.listen(port, () => console.log('Finance application listening'));
