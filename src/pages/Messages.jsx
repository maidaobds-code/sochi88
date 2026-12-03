import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { CURRENCIES, money, pctLabel, today } from '../format.js';
import { applyFormula } from '../shared/config.js';
import { useAuth } from '../App.jsx';
import DateNav from '../components/DateNav.jsx';
import { MoneyLines } from '../components/Money.jsx';

const EXAMPLE = `Anh Nam thu 1,5tr tiền hàng
Chị Lan chi 200k ship
Hùng 3 thùng x 120k nước
Tanaka thu 5000 yên
Sato trả 1,2man
Kimura nhận ¥8,000 tiền nhà`;

const DRAFT_KEY = 'stc_message_draft';
const readDraft = () => { try { return localStorage.getItem(DRAFT_KEY) || ''; } catch { return ''; } };
const writeDraft = (v) => { try { localStorage.setItem(DRAFT_KEY, v); } catch { /* bỏ qua */ } };

export default function Messages() {
  const { parser, config } = useAuth();
  const [params, setParams] = useSearchParams();
  const date = params.get('date') || today();
  const [text, setText] = useState(readDraft);
  const [customers, setCustomers] = useState([]);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/customers?date=${date}`).then((d) => setCustomers(d.customers)).catch(() => {});
  }, [date]);

  useEffect(() => { writeDraft(text); }, [text]);

  // Ghép mỗi dòng với khách hàng có sẵn (không phân biệt hoa thường); loại tiền chưa ghi thì lấy theo khách
  const rows = useMemo(() => {
    const byName = new Map(customers.map((c) => [c.name.toLowerCase(), c]));
    return parser.parseMessages(text).map((r) => {
      const customer = byName.get(r.name.toLowerCase()) || null;
      const currency = r.currency || customer?.currency || 'VND';
      const warnings = [...r.warnings];
      if (!r.currency && r.amount) warnings.push(`Không ghi đơn vị, tính theo ${currency === 'JPY' ? 'tiền Nhật' : 'tiền Việt'}`);
      // Áp công thức: số tiền gốc -> thực tế (theo % riêng của khách hoặc % chung)
      const f = r.amount ? applyFormula(r.amount, r.type, currency, customer, config) : { amount: 0, base: 0, percent: 0 };
      return { ...r, customer, currency, warnings, base: r.amount, amount: f.amount, percent: f.percent };
    });
  }, [text, customers, parser, config]);

  const errors = rows.filter((r) => r.errors.length);
  const valid = rows.filter((r) => !r.errors.length);
  const newNames = [...new Set(valid.filter((r) => !r.customer).map((r) => r.name))];

  const sum = (type) => {
    const out = {};
    for (const r of valid) if (r.type === type) out[r.currency] = (out[r.currency] || 0) + r.amount;
    return out;
  };
  const thu = sum('thu'), chi = sum('chi');
  const net = Object.fromEntries(CURRENCIES.map((c) => [c, (thu[c] || 0) - (chi[c] || 0)]));

  // Tổng theo từng khách
  const perCustomer = useMemo(() => {
    const m = new Map();
    for (const r of valid) {
      const key = r.name.toLowerCase();
      const e = m.get(key) || { name: r.customer?.name || r.name, net: {} };
      e.net[r.currency] = (e.net[r.currency] || 0) + (r.type === 'thu' ? r.amount : -r.amount);
      m.set(key, e);
    }
    return [...m.values()];
  }, [valid]);

  const save = async () => {
    setStatus(null);
    if (!rows.length) return setStatus({ type: 'danger', text: 'Vui lòng nhập tin nhắn!' });
    if (errors.length) return setStatus({ type: 'danger', text: 'Có lỗi cú pháp, bạn cần sửa hết các dòng bôi đỏ trước khi lưu.' });
    if (newNames.length && !window.confirm(`Sẽ tạo ${newNames.length} khách hàng mới: ${newNames.join(', ')}.\nTiếp tục?`)) return;
    setBusy(true);
    try {
      const res = await api('/transactions/batch', {
        method: 'POST',
        body: {
          date,
          items: valid.map((r) => ({
            lineNo: r.lineNo,
            customerId: r.customer?.id,
            customerName: r.customer ? undefined : r.name,
            type: r.type, amount: r.base, currency: r.currency, note: r.note,
          })),
        },
      });
      setText('');
      setStatus({ type: 'success', text: `Đã lưu ${res.saved} khoản${res.createdCustomers ? `, tạo mới ${res.createdCustomers} khách hàng` : ''}.` });
      api(`/customers?date=${date}`).then((d) => setCustomers(d.customers)).catch(() => {});
    } catch (e) {
      setStatus({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <h4 className="mb-0">Nhập tin</h4>
        <Link className="small" to={`/?date=${date}`}>Xem danh sách khách hàng →</Link>
      </div>
      <div className="mb-3"><DateNav date={date} onChange={(d) => setParams({ date: d })} /></div>

      <div className="row g-3">
        <div className="col-lg-5">
          <textarea className="form-control font-monospace" rows={12} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={`Mỗi dòng một khoản: Tên + thu/chi + số tiền + ghi chú\n\n${EXAMPLE}`} />
          <div className="d-flex gap-2 mt-2 flex-wrap">
            <button className="btn btn-primary" onClick={save} disabled={busy || !rows.length}>
              {busy && <span className="spinner-border spinner-border-sm me-1" />}Lưu tất cả ({valid.length})
            </button>
            <button className="btn btn-outline-secondary" onClick={() => setText('')} disabled={!text}>Xóa trắng</button>
            {!text && <button className="btn btn-link" onClick={() => setText(EXAMPLE)}>Dán ví dụ</button>}
          </div>
          {status && <div className={`alert alert-${status.type} py-2 mt-2 small`}>{status.text}</div>}

          <details className="mt-3 small text-muted">
            <summary>Cách viết tin nhắn</summary>
            <ul className="mt-2 mb-0">
              <li>Thu (khách trả tiền cho bạn): {config.keywords.thu.map((w) => <code key={w} className="me-1">{w}</code>)}</li>
              <li>Chi (bạn trả tiền cho khách): {config.keywords.chi.map((w) => <code key={w} className="me-1">{w}</code>)}</li>
              <li>{config.defaultType ? `Không ghi thu/chi thì mặc định là ${config.defaultType}.` : 'Bắt buộc ghi thu/chi.'}</li>
              {CURRENCIES.map((c) => (
                <li key={c}>{c === 'VND' ? 'Tiền Việt' : 'Tiền Nhật'}: {config.units[c].map((u) => <code key={u.word} className="me-1" title={`x${u.mult}`}>{u.word}</code>)}{c === 'JPY' && <code>¥</code>}</li>
              ))}
              <li>Số lượng × đơn giá: <code>3 thùng {config.qtySeparators[0]} 120k</code></li>
              <li>Công thức: thu {pctLabel(config.formula.thuPercent)}, chi {pctLabel(config.formula.chiPercent)} (khách có % riêng thì dùng % riêng).</li>
              <li>Không ghi đơn vị thì dùng loại tiền mặc định của khách (khách mới: tiền Việt).</li>
              <li>Dòng bắt đầu bằng <code>#</code> sẽ được bỏ qua.</li>
            </ul>
          </details>
        </div>

        <div className="col-lg-7">
          <div className="card mb-3">
            <div className="card-header fw-semibold d-flex justify-content-between">
              <span>Kết quả phân tích</span>
              {errors.length > 0 && <span className="text-danger">{errors.length} dòng lỗi</span>}
            </div>
            {rows.length === 0 ? (
              <div className="card-body text-muted">Nhập tin nhắn bên trái để xem kết quả.</div>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead className="table-light">
                    <tr><th>#</th><th>Khách hàng</th><th>Loại</th><th className="text-end">Số tiền</th><th>Ghi chú</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.lineNo} className={r.errors.length ? 'table-danger' : ''}>
                        <td className="text-muted">{r.lineNo}</td>
                        {r.errors.length ? (
                          <td colSpan={4}>
                            <div className="font-monospace small">{r.raw}</div>
                            <div className="text-danger small">{r.errors.join('; ')}</div>
                          </td>
                        ) : (
                          <>
                            <td>
                              {r.customer
                                ? <Link to={`/customers/${r.customer.id}/${date}`}>{r.customer.name}</Link>
                                : <>{r.name} <span className="badge text-bg-warning">mới</span></>}
                            </td>
                            <td><span className={`badge ${r.type === 'thu' ? 'bg-success' : 'bg-danger'}`}>{r.type === 'thu' ? 'Thu' : 'Chi'}</span></td>
                            <td className={`text-end text-nowrap amount-${r.type}`}>
                              {money(r.amount, r.currency)}
                              {r.percent ? <div className="small text-muted">gốc {money(r.base, r.currency)} {pctLabel(r.percent)}</div> : null}
                              {r.warnings.length > 0 && <div className="small text-warning-emphasis" title={r.warnings.join('\n')}>⚠ {r.warnings[r.warnings.length - 1]}</div>}
                            </td>
                            <td className="small">{r.note}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {valid.length > 0 && (
            <div className="row g-3">
              <div className="col-md-6">
                <div className="card">
                  <div className="card-header fw-semibold">Tổng cộng</div>
                  <ul className="list-group list-group-flush">
                    <li className="list-group-item d-flex justify-content-between"><span>Tổng thu</span><span className="text-end"><MoneyLines values={thu} className="amount-thu" showZero /></span></li>
                    <li className="list-group-item d-flex justify-content-between"><span>Tổng chi</span><span className="text-end"><MoneyLines values={chi} className="amount-chi" showZero /></span></li>
                    <li className="list-group-item d-flex justify-content-between fw-semibold"><span>Chênh lệch</span><span className="text-end"><MoneyLines values={net} showZero convert /></span></li>
                  </ul>
                </div>
              </div>
              <div className="col-md-6">
                <div className="card">
                  <div className="card-header fw-semibold">Theo khách hàng</div>
                  <ul className="list-group list-group-flush">
                    {perCustomer.map((p) => (
                      <li key={p.name} className="list-group-item d-flex justify-content-between gap-2">
                        <span>{p.name}</span><span className="text-end fw-semibold"><MoneyLines values={p.net} /></span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
