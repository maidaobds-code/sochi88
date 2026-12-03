// Sản phẩm (danh mục, giá, tồn kho) và đơn hàng
import { db, getConfig } from './db.js';
import { createParser } from '../src/parseMessages.js';
import { CURRENCIES } from '../src/shared/config.js';
import { computeOrder, extractCustomer, hasLetter, normalize, splitAliases } from '../src/shared/order.js';

export function registerOrderRoutes(app, { auth, wrap, HttpError, isDate }) {
  const listProducts = (userId) =>
    db.prepare('SELECT * FROM products WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId);

  function getProduct(userId, id) {
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(Number(id), userId);
    if (!p) throw new HttpError(404, 'Không tìm thấy sản phẩm.');
    return p;
  }

  function productInput(body, userId, id = null) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) throw new HttpError(400, 'Vui lòng nhập tên sản phẩm.');
    if (!hasLetter(name)) throw new HttpError(400, 'Tên sản phẩm phải có chữ, không được chỉ có số.');
    if (name.length > 100) throw new HttpError(400, 'Tên sản phẩm quá dài.');
    const code = String(body.code || '').trim().slice(0, 30);
    if (code && !hasLetter(code)) throw new HttpError(400, 'Mã sản phẩm phải có chữ.');
    const price = Math.round(Number(body.price));
    if (!Number.isFinite(price) || price < 0 || price > 1e12) throw new HttpError(400, 'Đơn giá không hợp lệ.');
    if (!CURRENCIES.includes(body.currency)) throw new HttpError(400, 'Loại tiền không hợp lệ.');
    let stock = null;
    if (body.stock !== null && body.stock !== undefined && String(body.stock).trim() !== '') {
      stock = Number(body.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 1e9) throw new HttpError(400, 'Tồn kho phải là số nguyên ≥ 0 (để trống nếu không theo dõi).');
    }
    // Viết tắt: cách nhau bằng dấu phẩy, mỗi cái phải có chữ, không trùng với tên / mã / viết tắt của sản phẩm khác
    const aliasList = [...new Set(splitAliases(body.aliases).map((a) => a.replace(/\s+/g, ' ')))];
    if (aliasList.length > 20) throw new HttpError(400, 'Tối đa 20 viết tắt cho mỗi sản phẩm.');
    for (const a of aliasList) {
      if (!hasLetter(a)) throw new HttpError(400, `Viết tắt "${a}" phải có chữ, không được chỉ có số.`);
      if (a.length > 30) throw new HttpError(400, `Viết tắt "${a}" quá dài.`);
    }
    const mine = [name, code, ...aliasList].filter(Boolean).map(normalize);
    for (const other of listProducts(userId)) {
      if (other.id === id) continue;
      const theirs = new Set([other.name, other.code, ...splitAliases(other.aliases)].filter(Boolean).map(normalize));
      const clash = mine.find((k) => theirs.has(k));
      if (clash) throw new HttpError(400, `"${clash}" đã dùng cho sản phẩm "${other.name}".`);
    }
    if (new Set(mine).size !== mine.length) throw new HttpError(400, 'Tên, mã và viết tắt không được trùng nhau.');
    return { name, code, aliases: aliasList.join(', '), unit: String(body.unit || '').trim().slice(0, 20), price, currency: body.currency, stock };
  }

  app.get('/api/products', auth, (req, res) => res.json({ products: listProducts(req.user.id) }));

  app.post('/api/products', auth, wrap((req, res) => {
    const p = productInput(req.body, req.user.id);
    const r = db.prepare('INSERT INTO products (user_id, name, code, aliases, unit, price, currency, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.id, p.name, p.code, p.aliases, p.unit, p.price, p.currency, p.stock);
    res.status(201).json({ product: getProduct(req.user.id, r.lastInsertRowid) });
  }));

  app.put('/api/products/:id', auth, wrap((req, res) => {
    getProduct(req.user.id, req.params.id);
    const p = productInput(req.body, req.user.id, Number(req.params.id));
    db.prepare('UPDATE products SET name = ?, code = ?, aliases = ?, unit = ?, price = ?, currency = ?, stock = ? WHERE id = ? AND user_id = ?')
      .run(p.name, p.code, p.aliases, p.unit, p.price, p.currency, p.stock, Number(req.params.id), req.user.id);
    res.json({ product: getProduct(req.user.id, req.params.id) });
  }));

  app.delete('/api/products/:id', auth, wrap((req, res) => {
    getProduct(req.user.id, req.params.id);
    db.prepare('DELETE FROM products WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    res.json({ ok: true });
  }));

  // ---- Đơn hàng ----
  app.get('/api/orders', auth, wrap((req, res) => {
    const date = isDate(req.query.date) ? req.query.date : null;
    const orders = db.prepare(`
      SELECT o.*, c.name AS customer_name FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.user_id = :uid AND (:date IS NULL OR o.date = :date)
      ORDER BY o.id DESC LIMIT 100`).all({ uid: req.user.id, date });
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id');
    res.json({ orders: orders.map((o) => ({ ...o, items: items.all(o.id) })) });
  }));

  // Tạo đơn: server tính lại theo giá & tồn kho hiện tại, trừ kho, ghi sổ thu chi
  app.post('/api/orders', auth, wrap((req, res) => {
    const { date, currency, input, note } = req.body;
    if (!isDate(date)) throw new HttpError(400, 'Ngày không hợp lệ.');
    if (!CURRENCIES.includes(currency)) throw new HttpError(400, 'Loại tiền không hợp lệ.');
    const text = String(input || '').slice(0, 10000);
    if (!text.trim()) throw new HttpError(400, 'Vui lòng nhập đơn hàng.');

    // Tên khách nằm ở dòng đầu của đơn
    const { name, body } = extractCustomer(text);
    if (!name) throw new HttpError(400, 'Dòng đầu phải là tên khách (không có số), hoặc viết "Tên khách: hàng...".');
    if (name.length > 100) throw new HttpError(400, 'Tên khách quá dài.');

    db.exec('BEGIN');
    try {
      let customer = db.prepare('SELECT * FROM customers WHERE user_id = ? AND name = ? COLLATE NOCASE').get(req.user.id, name);
      if (!customer) {
        const r = db.prepare('INSERT INTO customers (user_id, name, currency) VALUES (?, ?, ?)').run(req.user.id, name, currency);
        customer = { id: r.lastInsertRowid, name };
      }

      // Tiền khách trả nằm ngay trong danh sách (phần chỉ có số tiền)
      const config = getConfig();
      const parser = createParser(config);
      const result = computeOrder(body, listProducts(req.user.id), currency, (s) => parser.parseAmountText(s),
        { jpyRate: config.jpyRate, rounding: config.formula.rounding });
      if (!result.lines.length) throw new HttpError(400, 'Không đọc được món hàng nào.');
      if (result.paymentErrors.length) throw new HttpError(400, `Tiền khách trả: ${result.paymentErrors.join('; ')}.`);
      if (result.paid > 1e13) throw new HttpError(400, 'Số tiền khách trả không hợp lệ.');

      const o = db.prepare(`INSERT INTO orders (user_id, customer_id, date, currency, total, paid, change, input, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(req.user.id, customer.id, date, currency, result.total, result.paid, result.change, text, String(note || '').slice(0, 500));
      const orderId = o.lastInsertRowid;

      const addItem = db.prepare(`INSERT INTO order_items (order_id, product_id, input_name, product_name, qty, charged_qty, price, amount, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL');
      for (const l of result.lines) {
        addItem.run(orderId, l.product?.id ?? null, l.name, l.product?.name ?? '', l.qty, l.chargedQty, l.price, l.amount, l.status);
        if (l.product && l.chargedQty > 0) takeStock.run(l.chargedQty, l.product.id);
      }

      // Ghi sổ: thu tiền khách trả, chi tiền trả lại (nếu có)
      const addTx = db.prepare(`INSERT INTO transactions (user_id, customer_id, date, type, amount, currency, note) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      if (result.paid > 0) addTx.run(req.user.id, customer.id, date, 'thu', result.paid, currency, `Đơn hàng #${orderId}: khách trả`);
      if (result.change > 0 && result.paid > 0) addTx.run(req.user.id, customer.id, date, 'chi', result.change, currency, `Đơn hàng #${orderId}: trả lại tiền thừa`);

      db.exec('COMMIT');
      res.status(201).json({ orderId, customerId: customer.id, total: result.total, paid: result.paid, change: result.change });
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }));
}
