import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.VERCEL
  ? path.join(process.env.TMPDIR || process.env.TEMP || '/tmp', 'sochi88-data')
  : path.resolve(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    totp_secret TEXT,
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,                       -- YYYY-MM-DD
    type TEXT NOT NULL CHECK (type IN ('thu', 'chi')),
    amount INTEGER NOT NULL CHECK (amount > 0), -- VNĐ
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tx_customer_date ON transactions(customer_id, date);
  CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);
`);

// ---- Nâng cấp: 2 loại tiền (VND, JPY) + tỷ giá ----
function addColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn('transactions', 'currency', "TEXT NOT NULL DEFAULT 'VND' CHECK (currency IN ('VND', 'JPY'))");
addColumn('customers', 'currency', "TEXT NOT NULL DEFAULT 'VND' CHECK (currency IN ('VND', 'JPY'))");
addColumn('users', 'jpy_rate', 'REAL NOT NULL DEFAULT 0'); // 1 ¥ = ? đ (0 = chưa cài)

// ---- Nâng cấp: quyền quản trị, cấu hình chung, công thức % ----
addColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user'))");
addColumn('users', 'parent_user_id', 'INTEGER');
addColumn('customers', 'thu_percent', 'REAL');   // NULL = dùng % chung
addColumn('customers', 'chi_percent', 'REAL');
addColumn('transactions', 'base_amount', 'INTEGER'); // số tiền gốc trước khi áp %
addColumn('transactions', 'percent', 'REAL');         // % đã áp
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS calculation_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL, calculation_date TEXT NOT NULL, currency TEXT NOT NULL,
  input TEXT NOT NULL, stake INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0,
  payout INTEGER NOT NULL DEFAULT 0, profit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', region TEXT NOT NULL DEFAULT 'Miền Bắc', station TEXT NOT NULL DEFAULT 'Tất cả',
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
addColumn('calculation_history', 'status', "TEXT NOT NULL DEFAULT 'pending'");
addColumn('calculation_history', 'region', "TEXT NOT NULL DEFAULT 'Miền Bắc'");
addColumn('calculation_history', 'station', "TEXT NOT NULL DEFAULT 'Tất cả'");
addColumn('calculation_history', 'formula_json', "TEXT NOT NULL DEFAULT ''");
// Tài khoản tạo đầu tiên là quản trị
db.exec(`UPDATE users SET role = 'admin' WHERE id = (SELECT MIN(id) FROM users) AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')`);

// ---- Mật khẩu (scrypt) ----
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// ---- Tài khoản quản trị đầu tiên ----
export function ensureAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count > 0) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  if (process.env.VERCEL && !process.env.ADMIN_PASSWORD) {
    throw new Error('Thiếu ADMIN_PASSWORD trong Vercel Environment Variables.');
  }
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')").run(username, hashPassword(password));
  if (!process.env.ADMIN_PASSWORD && !process.env.VERCEL) {
    const file = path.join(DATA_DIR, 'admin-initial-password.txt');
    fs.writeFileSync(file, `Tài khoản: ${username}\nMật khẩu: ${password}\n\nHãy đổi mật khẩu sau lần đăng nhập đầu tiên rồi xóa file này.\n`);
    console.log(`\n[setup] Đã tạo tài khoản "${username}". Mật khẩu ban đầu lưu tại: ${file}\n`);
  }
}

// ---- Cấu hình chung (từ khóa, đơn vị, công thức) ----
import { DEFAULT_CONFIG, validateConfig } from '../src/shared/config.js';

let configCache = null;
export function getConfig() {
  if (configCache) return configCache;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'config'").get();
  try {
    configCache = row ? validateConfig(JSON.parse(row.value)) : validateConfig(DEFAULT_CONFIG);
  } catch {
    configCache = validateConfig(DEFAULT_CONFIG);
  }
  return configCache;
}

export function saveConfig(input) {
  const cfg = validateConfig(input); // ném lỗi nếu sai
  db.prepare("INSERT INTO settings (key, value) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(cfg));
  configCache = cfg;
  return cfg;
}

// ---- Sản phẩm & đơn hàng ----
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL CHECK (price >= 0),
    currency TEXT NOT NULL DEFAULT 'VND' CHECK (currency IN ('VND', 'JPY')),
    stock INTEGER,                         -- NULL = không theo dõi tồn kho
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id);

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (currency IN ('VND', 'JPY')),
    total INTEGER NOT NULL,      -- tiền các món có hàng
    paid INTEGER NOT NULL,       -- khách đã trả
    change INTEGER NOT NULL,     -- paid - total
    input TEXT NOT NULL,         -- danh sách khách gửi
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_orders_user_date ON orders(user_id, date);

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    input_name TEXT NOT NULL,
    product_name TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL,
    charged_qty INTEGER NOT NULL,
    price INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL
  );
`);

// ---- Viết tắt sản phẩm ----
addColumn('products', 'aliases', "TEXT NOT NULL DEFAULT ''"); // "cc, coca, cô ca"

// Chuyển tỷ giá cũ (lưu theo tài khoản) vào cấu hình chung nếu cấu hình chưa có
{
  const cfg = getConfig();
  if (!cfg.jpyRate) {
    const row = db.prepare("SELECT jpy_rate FROM users WHERE role = 'admin' AND jpy_rate > 0 ORDER BY id LIMIT 1").get();
    if (row) saveConfig({ ...cfg, jpyRate: row.jpy_rate });
  }
}
