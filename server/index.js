import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import net from 'node:net';
import { db, ensureAdmin, hashPassword, verifyPassword, getConfig, saveConfig } from './db.js';
import { generateSecret, verifyTotp, otpauthUrl } from './totp.js';
import { registerDataRoutes } from './routes-data.js';
import { registerOrderRoutes } from './routes-orders.js';
import { registerLotteryRoutes } from './routes-lottery.js';
import { supabaseEnabled, findCloudUser, listCloudUsers, createCloudUser, updateCloudUser, deleteCloudUser,
  listCloudHistory, createCloudHistory, updateCloudHistory, deleteCloudHistory, deleteCloudCustomerHistory, getCloudSetting, saveCloudSetting } from './supabase.js';
import { validateConfig } from '../src/shared/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const isVercel = !!process.env.VERCEL;
const portArgIndex = process.argv.indexOf('--port');
const cliPort = portArgIndex >= 0 ? Number(process.argv[portArgIndex + 1]) : 0;
const REQUESTED_PORT = cliPort || Number(process.env.PORT) || 5173;

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

async function findPortPair(start) {
  for (let port = start; port < start + 100; port += 2) {
    if (await portIsFree(port) && await portIsFree(port + 1)) return port;
  }
  throw new Error(`Không tìm được cổng trống từ ${start} đến ${start + 99}.`);
}

const PORT = isVercel ? REQUESTED_PORT : await findPortPair(REQUESTED_PORT);
const isProd = isVercel || process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
const SESSION_DAYS = 7;
const COOKIE = 'stc_session';
const ROOT_ADMIN_USERNAME = String(process.env.ADMIN_USERNAME || 'admin').toLowerCase();

ensureAdmin();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// ---------------- Helpers ----------------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sessionSecret = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || 'local-session-secret';
function signedToken(user) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, username: user.username, role: user.role, exp: Date.now() + SESSION_DAYS * 86400_000 })).toString('base64url');
  const signature = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
function readSignedToken(token) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try { const value = JSON.parse(Buffer.from(payload, 'base64url').toString()); return value.exp > Date.now() ? value : null; } catch { return null; }
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (e) { next(e); }
};

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function setSessionCookie(res, token, maxAgeSec) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// Chặn CSRF: mọi request ghi dữ liệu phải là JSON (form HTML không gửi được content-type này)
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Yêu cầu không hợp lệ' });
  }
  next();
});

async function authenticate(req, res, next) {
  const token = readCookie(req, COOKIE);
  if (!token) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (isVercel) {
    const signed = readSignedToken(token);
    if (!signed) return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn' });
    const user = supabaseEnabled ? await findCloudUser(signed.username)
      : db.prepare('SELECT id, username, totp_enabled, jpy_rate, role FROM users WHERE username = ?').get(signed.username);
    if (!user) return res.status(401).json({ error: 'Tài khoản không tồn tại' });
    req.user = { id: user.id, username: user.username, totpEnabled: !!user.totp_enabled, jpyRate: user.jpy_rate || 0, role: user.role, isRootAdmin: user.username.toLowerCase() === ROOT_ADMIN_USERNAME };
    return next();
  }
  const row = db.prepare(`
    SELECT u.id, u.username, u.totp_enabled, u.jpy_rate, u.role, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`).get(sha256(token));
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn' });
  }
  req.user = { id: row.id, username: row.username, totpEnabled: !!row.totp_enabled, jpyRate: row.jpy_rate, role: row.role, isRootAdmin: row.username.toLowerCase() === ROOT_ADMIN_USERNAME };
  req.sessionHash = sha256(token);
  next();
}

const auth = (req, res, next) => { authenticate(req, res, next).catch(next); };

// Giới hạn số lần đăng nhập sai: 5 lần / 15 phút cho mỗi IP + tài khoản
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60_000);
  attempts.set(key, list);
  return list.length >= 5;
}
function recordFailure(key) {
  attempts.set(key, [...(attempts.get(key) || []), Date.now()]);
}

// ---------------- Auth ----------------
app.post('/api/auth/login', wrap(async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const code = String(req.body.code || '').trim();
  if (!username) throw new HttpError(400, 'Vui lòng nhập Tài khoản.');
  if (!password) throw new HttpError(400, 'Vui lòng nhập Mật khẩu.');

  const key = `${req.ip}|${username.toLowerCase()}`;
  if (tooManyAttempts(key)) throw new HttpError(429, 'Bạn đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút.');

  let user = supabaseEnabled ? await findCloudUser(username, true) : db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user && supabaseEnabled && username.toLowerCase() === String(process.env.ADMIN_USERNAME || 'admin').toLowerCase()
    && password === process.env.ADMIN_PASSWORD) {
    user = await createCloudUser({ username, password_hash: hashPassword(password), role: 'admin' });
  }
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordFailure(key);
    throw new HttpError(401, 'Tài khoản hoặc mật khẩu không đúng.');
  }
  if (user.totp_enabled) {
    if (!code) throw new HttpError(401, 'Vui lòng nhập Mã xác thực.');
    if (!verifyTotp(user.totp_secret, code)) {
      recordFailure(key);
      throw new HttpError(401, 'Mã xác thực không đúng.');
    }
  }
  attempts.delete(key);

  const token = isVercel ? signedToken(user) : crypto.randomBytes(32).toString('base64url');
  if (!isVercel) {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), user.id, Date.now() + SESSION_DAYS * 86400_000);
  }
  setSessionCookie(res, token, SESSION_DAYS * 86400);
  res.json({ user: { id: user.id, username: user.username, totpEnabled: !!user.totp_enabled, jpyRate: user.jpy_rate || 0, role: user.role, isRootAdmin: user.username.toLowerCase() === ROOT_ADMIN_USERNAME } });
}));

// Tỷ giá quy đổi: 1 ¥ = jpyRate đ
app.put('/api/settings', auth, wrap((req, res) => {
  const rate = Number(req.body.jpyRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100000) throw new HttpError(400, 'Tỷ giá không hợp lệ.');
  db.prepare('UPDATE users SET jpy_rate = ? WHERE id = ?').run(rate, req.user.id);
  res.json({ jpyRate: rate });
}));

app.post('/api/auth/logout', auth, (req, res) => {
  if (!isVercel) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  setSessionCookie(res, '', 0);
  res.json({ ok: true });
});

app.get('/api/auth/me', auth, (req, res) => res.json({ user: req.user }));

app.post('/api/auth/change-password', auth, wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = supabaseEnabled ? await findCloudUser(req.user.username, true) : db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(String(currentPassword || ''), user.password_hash)) throw new HttpError(400, 'Mật khẩu hiện tại không đúng.');
  if (String(newPassword || '').length < 8) throw new HttpError(400, 'Mật khẩu mới phải có ít nhất 8 ký tự.');
  if (String(newPassword || '').length > 200) throw new HttpError(400, 'Mật khẩu mới quá dài.');
  const passwordHash = hashPassword(newPassword);
  if (supabaseEnabled) await updateCloudUser(req.user.id, { password_hash: passwordHash });
  else db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, req.user.id);
  // Đăng xuất các phiên khác
  if (!supabaseEnabled) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.sessionHash);
  res.json({ ok: true });
}));

async function readTwoFactorState(account) {
  const user = supabaseEnabled
    ? await findCloudUser(account.username, true)
    : db.prepare('SELECT id, totp_secret, totp_enabled FROM users WHERE id = ?').get(account.id);
  if (!user || user.id !== account.id) throw new HttpError(401, 'Tài khoản không tồn tại');
  return user;
}

async function saveTwoFactorState(user, secret, enabled) {
  const updated = supabaseEnabled
    ? await updateCloudUser(user.id, { totp_secret: secret, totp_enabled: enabled }, {
      totp_secret: user.totp_secret,
      totp_enabled: user.totp_enabled,
    })
    : db.prepare(`
        UPDATE users SET totp_secret = ?, totp_enabled = ?
        WHERE id = ? AND totp_secret IS ? AND totp_enabled = ?
      `).run(secret, Number(enabled), user.id, user.totp_secret, user.totp_enabled).changes;
  if (!updated) throw new HttpError(409, 'Cài đặt xác thực vừa thay đổi. Vui lòng thử lại.');
}

app.post('/api/auth/2fa/setup', auth, wrap(async (req, res) => {
  const user = await readTwoFactorState(req.user);
  if (user.totp_enabled) throw new HttpError(400, 'Mã xác thực đã được bật.');
  const secret = generateSecret();
  const url = otpauthUrl(secret, req.user.username);
  const qr = await QRCode.toDataURL(url);
  await saveTwoFactorState(user, secret, false);
  res.json({ secret, url, qr });
}));

app.post('/api/auth/2fa/enable', auth, wrap(async (req, res) => {
  const user = await readTwoFactorState(req.user);
  if (!user.totp_secret) throw new HttpError(400, 'Hãy tạo mã bí mật trước.');
  if (!verifyTotp(user.totp_secret, req.body.code)) throw new HttpError(400, 'Mã xác thực không đúng.');
  await saveTwoFactorState(user, user.totp_secret, true);
  res.json({ ok: true });
}));

app.post('/api/auth/2fa/disable', auth, wrap(async (req, res) => {
  const user = await readTwoFactorState(req.user);
  if (!user.totp_enabled) throw new HttpError(400, 'Mã xác thực chưa được bật.');
  if (!verifyTotp(user.totp_secret, req.body.code)) throw new HttpError(400, 'Mã xác thực không đúng.');
  await saveTwoFactorState(user, null, false);
  res.json({ ok: true });
}));

// ---------------- Cấu hình chung (trang Quản trị) ----------------
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Chỉ quản trị viên mới được thay đổi.' });
  next();
}

function rootAdminOnly(req, res, next) {
  if (!req.user.isRootAdmin) return res.status(403).json({ error: 'Chỉ tài khoản quản trị gốc trên Vercel mới được quản lý tài khoản.' });
  next();
}

app.get('/api/users', auth, rootAdminOnly, wrap(async (req, res) => {
  const users = supabaseEnabled ? await listCloudUsers() : db.prepare(`SELECT id, username, role, totp_enabled, created_at
    FROM users ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, username COLLATE NOCASE`).all();
  res.json({ users: users.map((user) => ({ ...user, totpEnabled: !!user.totp_enabled })) });
}));

app.post('/api/users', auth, rootAdminOnly, wrap(async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!/^[\p{L}\p{N}_.-]{3,50}$/u.test(username)) throw new HttpError(400, 'Tên đăng nhập phải có 3–50 ký tự, chỉ gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.');
  if (password.length < 8) throw new HttpError(400, 'Mật khẩu phải có ít nhất 8 ký tự.');
  if (password.length > 200) throw new HttpError(400, 'Mật khẩu quá dài.');
  const exists = supabaseEnabled ? await findCloudUser(username, true) : db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username);
  if (exists) throw new HttpError(409, 'Tên đăng nhập đã tồn tại.');
  const user = supabaseEnabled
    ? await createCloudUser({ username, password_hash: hashPassword(password), role: 'user', parent_user_id: req.user.id })
    : { id: db.prepare("INSERT INTO users (username, password_hash, role, parent_user_id) VALUES (?, ?, 'user', ?)").run(username, hashPassword(password), req.user.id).lastInsertRowid, username, role: 'user', parent_user_id: req.user.id };
  res.status(201).json({ user: { ...user, totpEnabled: false } });
}));

app.put('/api/users/:id/access', auth, rootAdminOnly, wrap(async (req, res) => {
  const id = supabaseEnabled ? req.params.id : Number(req.params.id);
  const role = String(req.body.role || 'user');
  const parentId = req.body.parentUserId === null || req.body.parentUserId === '' ? null : (supabaseEnabled ? String(req.body.parentUserId) : Number(req.body.parentUserId));
  if (!['admin', 'user'].includes(role)) throw new HttpError(400, 'Quyền tài khoản không hợp lệ.');
  const users = supabaseEnabled ? await listCloudUsers() : db.prepare('SELECT id, username, role, parent_user_id FROM users').all();
  const target = users.find((item) => String(item.id) === String(id));
  if (!target) throw new HttpError(404, 'Không tìm thấy tài khoản.');
  if (target.username.toLowerCase() === ROOT_ADMIN_USERNAME) throw new HttpError(400, 'Không thể thay đổi quyền hoặc phân cấp của tài khoản quản trị gốc.');
  if (String(id) === String(req.user.id) && role !== 'admin') throw new HttpError(400, 'Bạn không thể tự hạ quyền tài khoản đang đăng nhập.');
  if (parentId !== null) {
    if (String(parentId) === String(id)) throw new HttpError(400, 'Tài khoản không thể là tài khoản con của chính nó.');
    const byId = new Map(users.map((item) => [String(item.id), item]));
    if (!byId.has(String(parentId))) throw new HttpError(400, 'Tài khoản cha không tồn tại.');
    let cursor = byId.get(String(parentId));
    const visited = new Set();
    while (cursor) {
      if (String(cursor.id) === String(id)) throw new HttpError(400, 'Không thể tạo vòng lặp trong phân cấp tài khoản.');
      if (visited.has(String(cursor.id))) break;
      visited.add(String(cursor.id));
      cursor = cursor.parent_user_id ? byId.get(String(cursor.parent_user_id)) : null;
    }
  }
  const patch = { role, parent_user_id: parentId };
  const user = supabaseEnabled ? await updateCloudUser(id, patch) : (() => { db.prepare('UPDATE users SET role=?, parent_user_id=? WHERE id=?').run(role, parentId, id); return { ...target, ...patch }; })();
  res.json({ user });
}));

app.delete('/api/users/:id', auth, rootAdminOnly, wrap(async (req, res) => {
  const id = supabaseEnabled ? req.params.id : Number(req.params.id);
  const user = supabaseEnabled ? (await listCloudUsers()).find((item) => item.id === id) : db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id);
  if (!user) throw new HttpError(404, 'Không tìm thấy tài khoản.');
  if (user.role === 'admin' || user.id === req.user.id) throw new HttpError(400, 'Không thể xóa tài khoản quản trị.');
  if (supabaseEnabled) await deleteCloudUser(id); else db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
}));

function historyInput(body) {
  const text = (key, max = 10000) => String(body[key] || '').trim().slice(0, max);
  const number = (key) => { const value = Math.round(Number(body[key])); if (!Number.isFinite(value) || Math.abs(value) > 1e15) throw new HttpError(400, `${key} không hợp lệ.`); return value; };
  const status = ['pending', 'settled'].includes(body.status) ? body.status : 'pending';
  const formulaJson = text('formulaJson', 20000);
  if (formulaJson) { try { JSON.parse(formulaJson); } catch { throw new HttpError(400, 'Cấu hình phế không hợp lệ.'); } }
  const row = { customer_name: text('customerName', 100), calculation_date: text('date', 10), currency: text('currency', 3), input: text('input'), stake: number('stake'), paid: number('paid'), payout: number('payout'), profit: number('profit'), status, region: text('region', 30) || 'Miền Bắc', station: text('station', 100) || 'Tất cả', formula_json: formulaJson };
  if (!row.customer_name || !isDate(row.calculation_date) || !['VND', 'JPY'].includes(row.currency) || !row.input) throw new HttpError(400, 'Lịch sử tính tiền không hợp lệ.');
  if (!['Miền Bắc', 'Miền Trung', 'Miền Nam'].includes(row.region)) throw new HttpError(400, 'Vui lòng chọn đúng miền để đối chứng kết quả.');
  return row;
}
function customerProfileInput(body) {
  const customerName = String(body.customerName || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const currency = String(body.currency || '');
  const formulaJson = String(body.formulaJson || '').trim().slice(0, 20000);
  if (!customerName) throw new HttpError(400, 'Vui lòng nhập tên khách hàng.');
  if (!['VND', 'JPY'].includes(currency)) throw new HttpError(400, 'Loại tiền không hợp lệ.');
  try {
    const formula = JSON.parse(formulaJson);
    if (!Array.isArray(formula)) throw new Error();
  } catch { throw new HttpError(400, 'Cấu hình phế không hợp lệ.'); }
  return { customer_name: customerName, currency, formula_json: formulaJson };
}
const customerProfileSettingKey = (username) => `customer_profiles:${String(username).trim().toLowerCase()}`;
async function readCustomerProfiles(username) {
  const key = customerProfileSettingKey(username);
  const value = supabaseEnabled
    ? await getCloudSetting(key)
    : (() => { try { return JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || '[]'); } catch { return []; } })();
  return Array.isArray(value) ? value : [];
}
async function writeCustomerProfiles(username, profiles) {
  const key = customerProfileSettingKey(username);
  if (supabaseEnabled) await saveCloudSetting(key, profiles);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(profiles));
}
const sharingSettingKey = (username) => `history_sharing:${String(username).trim().toLowerCase()}`;
async function readSharing(username) {
  const key = sharingSettingKey(username);
  const value = supabaseEnabled
    ? await getCloudSetting(key)
    : (() => { try { return JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value || '{}'); } catch { return {}; } })();
  return {
    mode: value?.mode === 'all' ? 'all' : 'selected',
    customers: Array.isArray(value?.customers) ? value.customers : [],
    hiddenCustomers: Array.isArray(value?.hiddenCustomers) ? value.hiddenCustomers : [],
  };
}
async function writeSharing(username, sharing) {
  const key = sharingSettingKey(username);
  if (supabaseEnabled) await saveCloudSetting(key, sharing);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(sharing));
}
const sharedCustomerKey = (name, currency) => `${currency}|${String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi')}`;
async function filterSharedHistory(rows, requesterUsername) {
  const own = String(requesterUsername).toLowerCase();
  const owners = [...new Set(rows.map((row) => row.owner_username || row.username).filter((name) => name && name.toLowerCase() !== own))];
  const settings = new Map(await Promise.all(owners.map(async (owner) => [owner.toLowerCase(), await readSharing(owner)])));
  return rows.filter((row) => {
    const owner = String(row.owner_username || row.username || '').toLowerCase();
    if (owner === own) return true;
    const sharing = settings.get(owner) || { mode: 'selected', customers: [] };
    return sharing.mode === 'all' || sharing.customers.includes(sharedCustomerKey(row.customer_name, row.currency));
  });
}
function visibleAccountIds(users, rootId) {
  const visible = new Set([String(rootId)]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const user of users) {
      if (user.parent_user_id && visible.has(String(user.parent_user_id)) && !visible.has(String(user.id))) {
        visible.add(String(user.id));
        changed = true;
      }
    }
  }
  return visible;
}
app.get('/api/calculation-history', auth, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const currency = ['VND', 'JPY'].includes(req.query.currency) ? req.query.currency : null;
  const date = isDate(req.query.date) ? String(req.query.date) : null;
  const from = !date && isDate(req.query.from) ? String(req.query.from) : null;
  const to = !date && isDate(req.query.to) ? String(req.query.to) : null;
  if (supabaseEnabled) {
    const users = await listCloudUsers();
    const visibleIds = visibleAccountIds(users, req.user.id);
    const usernames = users.filter((user) => visibleIds.has(String(user.id))).map((user) => user.username);
    const rows = (await listCloudHistory(usernames.length ? usernames : [req.user.username], currency, date, from, to))
      .map((row) => ({ ...row, owner_username: row.username }));
    const visibleRows = await filterSharedHistory(rows, req.user.username);
    return res.json({ history: visibleRows.map((row) => ({ ...row, can_edit: row.username.toLowerCase() === req.user.username.toLowerCase() })) });
  }
  const users = db.prepare('SELECT id, username, parent_user_id FROM users').all();
  const visibleIds = [...visibleAccountIds(users, req.user.id)].map(Number);
  const placeholders = visibleIds.map(() => '?').join(',');
  const currencyWhere = currency ? ' AND h.currency = ?' : '';
  const dateWhere = date ? ' AND h.calculation_date = ?' : '';
  const fromWhere = from ? ' AND h.calculation_date >= ?' : '';
  const toWhere = to ? ' AND h.calculation_date <= ?' : '';
  const limit = from || to ? 1000 : 200;
  const params = [...visibleIds, ...(currency ? [currency] : []), ...(date ? [date] : []), ...(from ? [from] : []), ...(to ? [to] : [])];
  const rows = db.prepare(`SELECT h.*, u.username AS owner_username FROM calculation_history h JOIN users u ON u.id = h.user_id WHERE h.user_id IN (${placeholders})${currencyWhere}${dateWhere}${fromWhere}${toWhere} ORDER BY h.updated_at DESC LIMIT ${limit}`).all(...params);
  const visibleRows = await filterSharedHistory(rows, req.user.username);
  res.json({ history: visibleRows.map((row) => ({ ...row, can_edit: row.user_id === req.user.id })) });
}));
app.post('/api/calculation-history', auth, wrap(async (req, res) => {
  const row = historyInput(req.body);
  const history = supabaseEnabled ? await createCloudHistory({ ...row, username: req.user.username }) : (() => {
    const result = db.prepare(`INSERT INTO calculation_history (user_id, customer_name, calculation_date, currency, input, stake, paid, payout, profit, status, region, station, formula_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(req.user.id, row.customer_name, row.calculation_date, row.currency, row.input, row.stake, row.paid, row.payout, row.profit, row.status, row.region, row.station, row.formula_json);
    return { id: result.lastInsertRowid, ...row };
  })();
  res.status(201).json({ history });
}));
app.put('/api/calculation-history/:id', auth, wrap(async (req, res) => {
  const row = historyInput(req.body); const id = supabaseEnabled ? req.params.id : Number(req.params.id);
  const history = supabaseEnabled ? await updateCloudHistory(id, req.user.username, row) : (() => { db.prepare(`UPDATE calculation_history SET customer_name=?, calculation_date=?, currency=?, input=?, stake=?, paid=?, payout=?, profit=?, status=?, region=?, station=?, formula_json=?, updated_at=datetime('now') WHERE id=? AND user_id=?`).run(row.customer_name,row.calculation_date,row.currency,row.input,row.stake,row.paid,row.payout,row.profit,row.status,row.region,row.station,row.formula_json,id,req.user.id); return { id, ...row }; })();
  res.json({ history });
}));
app.delete('/api/calculation-history/customer/all', auth, wrap(async (req, res) => {
  const customerName = String(req.body.customerName || '').trim().slice(0, 100);
  const currency = String(req.body.currency || '');
  if (!customerName || !['VND', 'JPY'].includes(currency)) throw new HttpError(400, 'Khách hàng không hợp lệ.');
  if (supabaseEnabled) await deleteCloudCustomerHistory(req.user.username, customerName, currency);
  else db.prepare('DELETE FROM calculation_history WHERE user_id=? AND customer_name=? COLLATE NOCASE AND currency=?').run(req.user.id, customerName, currency);
  res.json({ ok: true });
}));
app.delete('/api/calculation-history/:id', auth, wrap(async (req, res) => {
  const id = supabaseEnabled ? req.params.id : Number(req.params.id);
  if (supabaseEnabled) await deleteCloudHistory(id, req.user.username); else db.prepare('DELETE FROM calculation_history WHERE id=? AND user_id=?').run(id, req.user.id);
  res.json({ ok: true });
}));

app.get('/api/history-sharing', auth, wrap(async (req, res) => {
  const users = supabaseEnabled ? await listCloudUsers() : db.prepare('SELECT id, username, parent_user_id FROM users').all();
  const current = users.find((item) => String(item.id) === String(req.user.id));
  const parent = current?.parent_user_id ? users.find((item) => String(item.id) === String(current.parent_user_id)) : null;
  const sharing = await readSharing(req.user.username);
  res.json({ ...sharing, parentUsername: parent?.username || null, hasChildren: users.some((item) => String(item.parent_user_id) === String(req.user.id)) });
}));
app.put('/api/history-sharing', auth, wrap(async (req, res) => {
  const sharing = await readSharing(req.user.username);
  sharing.mode = req.body.mode === 'all' ? 'all' : 'selected';
  await writeSharing(req.user.username, sharing);
  res.json(sharing);
}));
app.put('/api/history-sharing/customer', auth, wrap(async (req, res) => {
  const customerName = String(req.body.customerName || '').trim().slice(0, 100);
  const currency = String(req.body.currency || '');
  if (!customerName || !['VND', 'JPY'].includes(currency)) throw new HttpError(400, 'Khách hàng không hợp lệ.');
  const sharing = await readSharing(req.user.username);
  const key = sharedCustomerKey(customerName, currency);
  const customers = new Set(sharing.customers);
  if (req.body.shared === true) customers.add(key); else customers.delete(key);
  sharing.customers = [...customers];
  await writeSharing(req.user.username, sharing);
  res.json(sharing);
}));
app.put('/api/history-sharing/hidden-customer', auth, wrap(async (req, res) => {
  const sharing = await readSharing(req.user.username);
  if (req.body.clearAll === true) sharing.hiddenCustomers = [];
  else {
    const owner = String(req.body.ownerUsername || '').trim().toLowerCase();
    const customerName = String(req.body.customerName || '').trim().slice(0, 100);
    const currency = String(req.body.currency || '');
    if (!owner || !customerName || !['VND', 'JPY'].includes(currency)) throw new HttpError(400, 'Khách hàng tài khoản con không hợp lệ.');
    const key = `${owner}|${sharedCustomerKey(customerName, currency)}`;
    const hidden = new Set(sharing.hiddenCustomers);
    if (req.body.hidden === true) hidden.add(key); else hidden.delete(key);
    sharing.hiddenCustomers = [...hidden];
  }
  await writeSharing(req.user.username, sharing);
  res.json(sharing);
}));

app.get('/api/customer-profiles', auth, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.json({ profiles: await readCustomerProfiles(req.user.username) });
}));
app.post('/api/customer-profiles', auth, wrap(async (req, res) => {
  const profile = customerProfileInput(req.body);
  const profiles = await readCustomerProfiles(req.user.username);
  const key = `${profile.currency}|${profile.customer_name.toLocaleLowerCase('vi')}`;
  const index = profiles.findIndex((item) => `${item.currency}|${String(item.customer_name || '').toLocaleLowerCase('vi')}` === key);
  const saved = { ...(index >= 0 ? profiles[index] : {}), ...profile, id: index >= 0 ? profiles[index].id : crypto.randomUUID(), updated_at: new Date().toISOString() };
  if (index >= 0) profiles[index] = saved; else profiles.unshift(saved);
  await writeCustomerProfiles(req.user.username, profiles);
  res.status(index >= 0 ? 200 : 201).json({ profile: saved });
}));

app.get('/api/config', auth, wrap(async (req, res) => {
  if (!supabaseEnabled) return res.json({ config: getConfig() });
  const cloud = await getCloudSetting('app_config');
  if (!cloud) {
    const initial = getConfig();
    await saveCloudSetting('app_config', initial);
    return res.json({ config: initial });
  }
  try { return res.json({ config: validateConfig(cloud) }); }
  catch { return res.json({ config: getConfig() }); }
}));

// Mọi tài khoản được tự chỉnh công thức Đề/Lô; các cấu hình hệ thống khác vẫn chỉ dành cho quản trị viên.
app.put('/api/config/lottery', auth, wrap(async (req, res) => {
  try {
    const current = supabaseEnabled ? (await getCloudSetting('app_config') || getConfig()) : getConfig();
    const config = validateConfig({ ...current, lottery: { types: req.body.types, pointAliases: req.body.pointAliases } });
    if (supabaseEnabled) await saveCloudSetting('app_config', config);
    else saveConfig(config);
    res.json({ config });
  } catch (e) {
    throw new HttpError(400, e.message);
  }
}));

app.put('/api/config', auth, adminOnly, wrap(async (req, res) => {
  try {
    const config = validateConfig(req.body.config);
    if (supabaseEnabled) await saveCloudSetting('app_config', config);
    else saveConfig(config);
    res.json({ config });
  } catch (e) {
    throw new HttpError(400, e.message);
  }
}));

registerDataRoutes(app, { auth, wrap, HttpError, isDate });
registerOrderRoutes(app, { auth, wrap, HttpError, isDate });
registerLotteryRoutes(app, { auth, wrap, HttpError, isDate });

app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dữ liệu không hợp lệ' });
  console.error(err);
  res.status(500).json({ error: 'Rất tiếc, có lỗi xử lý, bạn vui lòng thử lại!' });
});

// ---------------- Frontend ----------------
if (isProd && !isVercel) {
  const dist = path.join(ROOT, 'dist');
  app.use(express.static(dist, { index: false }));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else if (!isVercel) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    server: { middlewareMode: true, hmr: { port: PORT + 1 } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

if (!isVercel) {
  app.listen(PORT, '127.0.0.1', () => {
    if (PORT !== REQUESTED_PORT) console.log(`Cổng ${REQUESTED_PORT} đang bận, đã tự chuyển sang cổng ${PORT}.`);
    console.log(`Sổ Thu Chi đang chạy: http://localhost:${PORT}`);
  });
}

export default app;
