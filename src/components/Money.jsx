import { CURRENCIES, money, toVnd } from '../format.js';
import { useAuth } from '../App.jsx';

// Hiển thị số tiền theo từng loại tiền, mỗi loại một dòng. values = { VND: n, JPY: n }
export function MoneyLines({ values, className = '', showZero = false, zeroCurrency = 'VND', convert = false }) {
  const { user, config } = useAuth();
  let shown = CURRENCIES.filter((c) => values?.[c]);
  if (!shown.length && showZero) shown = [zeroCurrency];
  if (!shown.length) return <span className="text-muted">–</span>;
  const converted = convert && values.JPY ? toVnd(values, config.jpyRate || user.jpyRate) : null;
  return (
    <>
      {shown.map((c) => (
        <div key={c} className={`text-nowrap ${className} ${(values[c] || 0) < 0 ? 'amount-chi' : ''}`}>{money(values[c], c)}</div>
      ))}
      {converted !== null && (
        <div className="small text-muted text-nowrap" title="Quy đổi theo tỷ giá đã cài">≈ {money(converted, 'VND')}</div>
      )}
    </>
  );
}

// Cộng dồn: sumBy(rows, 'thu') -> { VND, JPY }
export function sumBy(rows, key, currencyKey = 'currency') {
  const out = {};
  for (const r of rows) out[r[currencyKey]] = (out[r[currencyKey]] || 0) + r[key];
  return out;
}
