// Đơn hàng: đọc danh sách "tên sản phẩm + số lượng", khớp với danh mục, tính tiền.
// Dùng chung cho trình duyệt (xem trước) và server (tính lại khi lưu).

// Bỏ dấu tiếng Việt, chữ thường, gộp khoảng trắng: "Mì Hảo Hảo" -> "mi hao hao"
export function normalize(s) {
  return String(s || '')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

export const hasLetter = (s) => /\p{L}/u.test(String(s || ''));

const QTY_END = /^(.*?\p{L}.*?)\s*(?:[x×*]\s*)?(\d{1,6})\s*(\p{L}{1,8})?$/u; // "Coca 3", "Coca x3", "Mì 10 gói"
const QTY_START = /^(\d{1,6})\s*(?:[x×*]\s*)?(\p{L}.*)$/u;                   // "3 Coca", "3x Coca"

// Tên khách ở đầu đơn:
//   "Anh Nam\nCoca 3, Mì 10\n500k"    -> dòng đầu không có số = tên khách
//   "Anh Nam: Coca 3, Mì 10, 500k"    -> phần trước dấu ":" ở dòng đầu = tên khách
// Trả về { name, body } (body = phần còn lại để đọc hàng & tiền trả).
export function extractCustomer(text) {
  const src = String(text || '').replace(/^\s+/, '');
  const nl = src.indexOf('\n');
  const first = (nl === -1 ? src : src.slice(0, nl)).trim();
  const rest = nl === -1 ? '' : src.slice(nl + 1);
  const colon = first.indexOf(':');
  if (colon > 0 && hasLetter(first.slice(0, colon))) {
    return { name: first.slice(0, colon).trim().replace(/\s+/g, ' '), body: `${first.slice(colon + 1)}\n${rest}` };
  }
  if (first && hasLetter(first) && !/\d/.test(first)) {
    return { name: first.replace(/[,.;]+$/, '').trim().replace(/\s+/g, ' '), body: rest };
  }
  return { name: '', body: src };
}

// Tách văn bản thành từng phần: xuống dòng, dấu phẩy, chấm, chấm phẩy.
// Dấu , . nằm giữa 2 chữ số (500.000, 1,5tr) là một phần của số nên không tách.
export function splitParts(text) {
  return String(text || '').split(/\n|;|(?<!\d)[,.]|[,.](?!\d)/).map((s) => s.trim()).filter(Boolean);
}

// Các chữ có thể đứng trước số tiền khách trả: "trả 500k", "khách đưa 1tr", "ck 300k"
const PAID_WORDS = new Set(['khách', 'khach', 'kh', 'đã', 'da', 'trả', 'tra', 'đưa', 'dua', 'tiền', 'tien', 'mặt', 'mat', 'ck',
  'chuyển', 'chuyen', 'khoản', 'khoan', 'gửi', 'gui', 'thanh', 'toán', 'toan', 'tt', 'nhận', 'nhan', 'thu',
  'paid', 'pay', 'cash', '支払', '入金', '受取', '現金']);

// Nếu phần này là số tiền khách trả thì trả về { amount, currency|null }, không thì null.
// parseAmount: hàm đọc số tiền theo cấu hình đơn vị (k, tr, yên...).
export function parsePaidPart(part, parseAmount) {
  const words = part.replace(/:/g, ' ').trim().split(/\s+/);
  while (words.length > 1 && PAID_WORDS.has(words[0].toLowerCase())) words.shift();
  return parseAmount(words.join(' '));
}

// Loại tiền đoán từ đơn vị khách ghi ở phần tiền trả (man, sen, yên... -> JPY; k, tr, đ -> VND).
// Trả về null nếu không ghi đơn vị hoặc ghi lẫn cả hai loại.
export function detectPaidCurrency(text, parseAmount) {
  const found = new Set();
  for (const part of splitParts(text)) {
    const paid = parsePaidPart(part, parseAmount);
    if (paid?.currency) found.add(paid.currency);
  }
  return found.size === 1 ? [...found][0] : null;
}

export function parseOrderLines(text, parts = splitParts(text)) {
  return parts.map((raw, i) => {
    let name = raw, qty = 1, m;
    if ((m = raw.match(QTY_START))) { qty = Number(m[1]); name = m[2]; }
    else if ((m = raw.match(QTY_END))) { name = m[1]; qty = Number(m[2]); }
    name = name.replace(/[\s:\-–]+$/, '').trim();
    return { index: i + 1, raw, name, qty };
  });
}

// Tìm sản phẩm: trùng tên hoặc mã (không dấu, không phân biệt hoa thường);
// nếu không trùng hẳn thì chỉ nhận khi có đúng 1 sản phẩm chứa tên đã gõ.
export function matchProduct(name, products) {
  const n = normalize(name);
  if (!n) return { product: null };
  const exact = products.find((p) => normalize(p.name) === n || (p.code && normalize(p.code) === n)
    || splitAliases(p.aliases).some((a) => normalize(a) === n));
  if (exact) return { product: exact, fuzzy: false };
  const partial = products.filter((p) => normalize(p.name).includes(n) || n.includes(normalize(p.name)));
  if (partial.length === 1) return { product: partial[0], fuzzy: true };
  return { product: null, candidates: partial.slice(0, 5) };
}

// Viết tắt của sản phẩm lưu dạng "cc, coca, cô ca"
export const splitAliases = (s) => String(s || '').split(',').map((a) => a.trim()).filter(Boolean);

// Quy đổi số tiền giữa 2 loại tiền theo tỷ giá (1 ¥ = rate đ), làm tròn theo bước của loại tiền đích.
// Trả về null nếu chưa cài tỷ giá.
export function convertAmount(amount, from, to, rate, rounding = {}) {
  if (from === to) return amount;
  if (!rate || rate <= 0) return null;
  const raw = from === 'JPY' ? amount * rate : amount / rate;
  const step = rounding[to] || 1;
  return Math.max(step, Math.round(raw / step) * step);
}

// Tính đơn: trả về từng dòng + tổng
// status: ok | partial (không đủ tồn kho, tính phần còn) | not_found | out_of_stock | wrong_currency | bad_qty
// parseAmount: hàm đọc số tiền (bộ đọc tin theo cấu hình). Phần nào chỉ là số tiền -> cộng vào tiền khách trả.
// options: { jpyRate, rounding } để nhân tỷ giá khi sản phẩm / tiền trả khác loại tiền của đơn.
export function computeOrder(text, products, currency, parseAmount, options = {}) {
  const { jpyRate = 0, rounding = {} } = options;
  const itemParts = [];
  const payments = [];
  const paymentErrors = [];
  for (const part of splitParts(text)) {
    const paid = parsePaidPart(part, parseAmount);
    if (!paid) { itemParts.push(part); continue; }
    const from = paid.currency || currency;
    const amount = convertAmount(paid.amount, from, currency, jpyRate, rounding);
    if (amount === null) paymentErrors.push(`"${part}" khác loại tiền của đơn (chưa cài tỷ giá)`);
    else payments.push({ raw: part, amount, original: from !== currency ? { amount: paid.amount, currency: from } : null });
  }

  const used = new Map(); // productId -> số lượng đã dùng trong đơn (để 2 dòng cùng món không vượt tồn kho)
  const lines = parseOrderLines(text, itemParts).map((l) => {
    const base = { ...l, product: null, price: 0, chargedQty: 0, amount: 0 };
    if (!Number.isInteger(l.qty) || l.qty <= 0) return { ...base, status: 'bad_qty' };
    const { product, fuzzy, candidates } = matchProduct(l.name, products);
    if (!product) return { ...base, status: 'not_found', candidates };
    // Giá sản phẩm khác loại tiền của đơn -> nhân tỷ giá
    const price = convertAmount(product.price, product.currency, currency, jpyRate, rounding);
    if (price === null) return { ...base, product, fuzzy, status: 'wrong_currency' };
    const converted = product.currency !== currency;
    let chargedQty = l.qty;
    if (product.stock !== null && product.stock !== undefined) {
      const left = product.stock - (used.get(product.id) || 0);
      chargedQty = Math.max(0, Math.min(l.qty, left));
    }
    used.set(product.id, (used.get(product.id) || 0) + chargedQty);
    const status = chargedQty === 0 ? 'out_of_stock' : chargedQty < l.qty ? 'partial' : 'ok';
    return { ...base, product, fuzzy, converted, price, chargedQty, amount: chargedQty * price, status };
  });

  const total = lines.reduce((s, l) => s + l.amount, 0);
  const paidNum = payments.reduce((s, p) => s + p.amount, 0);
  return {
    lines,
    payments,                    // các phần được hiểu là tiền khách trả
    paymentErrors,
    total,                       // tổng tiền các món có hàng
    paid: paidNum,               // khách đã trả
    change: paidNum - total,     // > 0: trả lại khách, < 0: khách còn thiếu
    missing: lines.filter((l) => l.status !== 'ok'),
  };
}

export const STATUS_LABEL = {
  ok: 'Có hàng',
  partial: 'Không đủ hàng',
  not_found: 'Không có trong danh mục',
  out_of_stock: 'Hết hàng',
  wrong_currency: 'Khác loại tiền (chưa cài tỷ giá)',
  bad_qty: 'Số lượng không hợp lệ',
};
