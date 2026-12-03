// Khách hàng, giao dịch (2 loại tiền VND / JPY), nhập hàng loạt từ tin nhắn, báo cáo
import { db, getConfig } from './db.js';
import { CURRENCIES, applyFormula, validatePercent } from '../src/shared/config.js';

export function registerDataRoutes(app, { auth, wrap, HttpError, isDate }) {
  const todayISO = () => new Date().toISOString().slice(0, 10);
  const currencyOf = (v, fallback = 'VND') => (CURRENCIES.includes(v) ? v : fallback);

  function getCustomer(userId, id) {
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND user_id = ?').get(Number(id), userId);
    if (!c) throw new HttpError(404, 'Không tìm thấy khách hàng.');
    return c;
  }

  function customerInput(body) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) throw new HttpError(400, 'Vui lòng nhập Tên khách hàng!');
    if (name.length > 100) throw new HttpError(400, 'Tên khách hàng quá dài.');
    let thuPercent, chiPercent;
    try {
      thuPercent = validatePercent(body.thu_percent);
      chiPercent = validatePercent(body.chi_percent);
    } catch (e) { throw new HttpError(400, e.message); }
    return {
      name,
      phone: String(body.phone || '').trim().slice(0, 30),
      note: String(body.note || '').trim().slice(0, 500),
      currency: currencyOf(body.currency),
      thu_percent: thuPercent,
      chi_percent: chiPercent,
    };
  }

  // Gom các dòng tổng theo loại tiền: { VND: {...}, JPY: {...} }
  const byCurrency = (rows, pick) => {
    const out = {};
    for (const r of rows) out[r.currency] = pick(r);
    return out;
  };

  // ---- Khách hàng ----
  app.get('/api/customers', auth, wrap((req, res) => {
    const date = isDate(req.query.date) ? req.query.date : todayISO();
    const customers = db.prepare(`
      SELECT id, name, phone, note, currency, thu_percent, chi_percent FROM customers
      WHERE user_id = ? ORDER BY name COLLATE NOCASE`).all(req.user.id);
    const sums = db.prepare(`
      SELECT customer_id, currency,
        COALESCE(SUM(CASE WHEN date = :date AND type = 'thu' THEN amount END), 0) AS day_thu,
        COALESCE(SUM(CASE WHEN date = :date AND type = 'chi' THEN amount END), 0) AS day_chi,
        COALESCE(SUM(CASE WHEN date <= :date THEN (CASE type WHEN 'thu' THEN amount ELSE -amount END) END), 0) AS balance
      FROM transactions WHERE user_id = :uid
      GROUP BY customer_id, currency`).all({ date, uid: req.user.id });
    const map = new Map(customers.map((c) => [c.id, { ...c, sums: {} }]));
    for (const s of sums) {
      const c = map.get(s.customer_id);
      if (c) c.sums[s.currency] = { day_thu: s.day_thu, day_chi: s.day_chi, balance: s.balance };
    }
    res.json({ date, customers: [...map.values()] });
  }));

  app.post('/api/customers', auth, wrap((req, res) => {
    const c = customerInput(req.body);
    const r = db.prepare('INSERT INTO customers (user_id, name, phone, note, currency, thu_percent, chi_percent) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.id, c.name, c.phone, c.note, c.currency, c.thu_percent, c.chi_percent);
    res.status(201).json({ customer: getCustomer(req.user.id, r.lastInsertRowid) });
  }));

  app.get('/api/customers/:id', auth, wrap((req, res) => {
    res.json({ customer: getCustomer(req.user.id, req.params.id) });
  }));

  app.put('/api/customers/:id', auth, wrap((req, res) => {
    getCustomer(req.user.id, req.params.id);
    const c = customerInput(req.body);
    db.prepare('UPDATE customers SET name = ?, phone = ?, note = ?, currency = ?, thu_percent = ?, chi_percent = ? WHERE id = ? AND user_id = ?')
      .run(c.name, c.phone, c.note, c.currency, c.thu_percent, c.chi_percent, Number(req.params.id), req.user.id);
    res.json({ customer: getCustomer(req.user.id, req.params.id) });
  }));

  app.delete('/api/customers/:id', auth, wrap((req, res) => {
    getCustomer(req.user.id, req.params.id);
    db.prepare('DELETE FROM customers WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    res.json({ ok: true });
  }));

  app.get('/api/customers/:id/transactions', auth, wrap((req, res) => {
    const customer = getCustomer(req.user.id, req.params.id);
    const date = isDate(req.query.date) ? req.query.date : todayISO();
    const day = db.prepare('SELECT * FROM transactions WHERE customer_id = ? AND date = ? ORDER BY id').all(customer.id, date);
    const history = db.prepare('SELECT * FROM transactions WHERE customer_id = ? ORDER BY date DESC, id DESC LIMIT 200').all(customer.id);
    const rows = db.prepare(`
      SELECT currency,
        COALESCE(SUM(CASE WHEN date = :date AND type = 'thu' THEN amount END), 0) AS day_thu,
        COALESCE(SUM(CASE WHEN date = :date AND type = 'chi' THEN amount END), 0) AS day_chi,
        COALESCE(SUM(CASE WHEN type = 'thu' THEN amount END), 0) AS all_thu,
        COALESCE(SUM(CASE WHEN type = 'chi' THEN amount END), 0) AS all_chi
      FROM transactions WHERE customer_id = :cid GROUP BY currency`).all({ date, cid: customer.id });
    res.json({ customer, date, day, history, totals: byCurrency(rows, ({ currency, ...r }) => r) });
  }));

  // ---- Giao dịch ----
  function txInput(body) {
    const type = body.type;
    const amount = Math.round(Number(body.amount));
    if (!['thu', 'chi'].includes(type)) throw new HttpError(400, 'Loại giao dịch không hợp lệ.');
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e13) throw new HttpError(400, 'Vui lòng nhập số tiền hợp lệ.');
    if (!isDate(body.date)) throw new HttpError(400, 'Ngày không hợp lệ.');
    if (!CURRENCIES.includes(body.currency)) throw new HttpError(400, 'Loại tiền không hợp lệ.');
    return { type, amount, date: body.date, currency: body.currency, note: String(body.note || '').trim().slice(0, 500) };
  }

  function getTx(userId, id) {
    const t = db.prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ?').get(Number(id), userId);
    if (!t) throw new HttpError(404, 'Không tìm thấy giao dịch.');
    return t;
  }

  // Áp công thức (% chung hoặc % riêng của khách) lên số tiền gốc
  const withFormula = (t, customer) => {
    const f = applyFormula(t.amount, t.type, t.currency, customer, getConfig());
    return { ...t, amount: f.amount, base_amount: f.percent ? f.base : null, percent: f.percent || null };
  };

  const insertTx = (userId, customer, input) => {
    const t = withFormula(input, customer);
    return db.prepare(`
      INSERT INTO transactions (user_id, customer_id, date, type, amount, base_amount, percent, currency, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId, customer.id, t.date, t.type, t.amount, t.base_amount, t.percent, t.currency, t.note);
  };

  app.post('/api/transactions', auth, wrap((req, res) => {
    const customer = getCustomer(req.user.id, req.body.customerId);
    const r = insertTx(req.user.id, customer, txInput(req.body));
    res.status(201).json({ transaction: getTx(req.user.id, r.lastInsertRowid) });
  }));

  // Lưu nhiều khoản một lần (từ trang Nhập tin). Khách chưa có sẽ được tạo mới.
  app.post('/api/transactions/batch', auth, wrap((req, res) => {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) throw new HttpError(400, 'Vui lòng nhập tin nhắn!');
    if (items.length > 500) throw new HttpError(400, 'Tối đa 500 dòng mỗi lần.');
    const findByName = db.prepare('SELECT * FROM customers WHERE user_id = ? AND name = ? COLLATE NOCASE');
    let created = 0;
    db.exec('BEGIN');
    try {
      items.forEach((item, i) => {
        let t;
        try { t = txInput({ ...item, date: req.body.date }); }
        catch (e) { throw new HttpError(400, `Dòng ${item.lineNo ?? i + 1}: ${e.message}`); }
        let customer;
        if (item.customerId) customer = getCustomer(req.user.id, item.customerId);
        else {
          const c = customerInput({ name: item.customerName, currency: t.currency });
          customer = findByName.get(req.user.id, c.name);
          if (!customer) {
            const r = db.prepare('INSERT INTO customers (user_id, name, currency) VALUES (?, ?, ?)').run(req.user.id, c.name, c.currency);
            customer = { id: r.lastInsertRowid, thu_percent: null, chi_percent: null };
            created++;
          }
        }
        insertTx(req.user.id, customer, t);
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    res.status(201).json({ saved: items.length, createdCustomers: created });
  }));

  app.put('/api/transactions/:id', auth, wrap((req, res) => {
    const old = getTx(req.user.id, req.params.id);
    const t = withFormula(txInput(req.body), getCustomer(req.user.id, old.customer_id));
    db.prepare(`UPDATE transactions SET date = ?, type = ?, amount = ?, base_amount = ?, percent = ?, currency = ?, note = ?
      WHERE id = ? AND user_id = ?`)
      .run(t.date, t.type, t.amount, t.base_amount, t.percent, t.currency, t.note, Number(req.params.id), req.user.id);
    res.json({ transaction: getTx(req.user.id, req.params.id) });
  }));

  app.delete('/api/transactions/:id', auth, wrap((req, res) => {
    getTx(req.user.id, req.params.id);
    db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    res.json({ ok: true });
  }));

  // ---- Báo cáo ----
  app.get('/api/report', auth, wrap((req, res) => {
    const today = todayISO();
    const from = isDate(req.query.from) ? req.query.from : today.slice(0, 8) + '01';
    const to = isDate(req.query.to) ? req.query.to : today;
    if (from > to) throw new HttpError(400, 'Khoảng ngày không hợp lệ.');
    const params = { uid: req.user.id, from, to };
    const byCustomer = db.prepare(`
      SELECT c.id, c.name, t.currency,
        COALESCE(SUM(CASE WHEN t.type = 'thu' THEN t.amount END), 0) AS thu,
        COALESCE(SUM(CASE WHEN t.type = 'chi' THEN t.amount END), 0) AS chi,
        COUNT(t.id) AS count
      FROM customers c
      JOIN transactions t ON t.customer_id = c.id AND t.date BETWEEN :from AND :to
      WHERE c.user_id = :uid
      GROUP BY c.id, t.currency ORDER BY c.name COLLATE NOCASE, t.currency DESC`).all(params);
    const byDay = db.prepare(`
      SELECT date, currency,
        COALESCE(SUM(CASE WHEN type = 'thu' THEN amount END), 0) AS thu,
        COALESCE(SUM(CASE WHEN type = 'chi' THEN amount END), 0) AS chi,
        COUNT(*) AS count
      FROM transactions WHERE user_id = :uid AND date BETWEEN :from AND :to
      GROUP BY date, currency ORDER BY date, currency DESC`).all(params);
    res.json({ from, to, byCustomer, byDay });
  }));
}
