const nfVi = new Intl.NumberFormat('vi-VN');
const nfJa = new Intl.NumberFormat('ja-JP');

export const CURRENCIES = ['VND', 'JPY'];
export const CURRENCY_LABEL = { VND: 'Tiền Việt (đ)', JPY: 'Tiền Nhật (¥)' };

export const money = (n, currency = 'VND') =>
  currency === 'JPY' ? `${n < 0 ? '-' : ''}¥${nfJa.format(Math.abs(n || 0))}` : `${nfVi.format(n || 0)} đ`;

// Quy đổi ¥ -> đ theo tỷ giá (1 ¥ = rate đ). Trả về null nếu chưa cài tỷ giá.
export function toVnd(sums, rate) {
  const vnd = sums.VND || 0;
  const jpy = sums.JPY || 0;
  if (!jpy) return vnd;
  if (!rate) return null;
  return Math.round(vnd + jpy * rate);
}

// "-5%" / "+2%"
export const pctLabel = (p) => `${p > 0 ? '+' : ''}${String(p).replace('.', ',')}%`;

const pad = (n) => String(n).padStart(2, '0');
export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISODate(new Date());

const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
export function viDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${WEEKDAYS[dt.getDay()]}, ${pad(d)}/${pad(m)}/${y}`;
}

export function shiftDate(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return toISODate(new Date(y, m - 1, d + days));
}
