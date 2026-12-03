import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { CURRENCIES, money, pctLabel, today, viDate } from '../format.js';
import { applyFormula } from '../shared/config.js';
import { useAuth } from '../App.jsx';
import DateNav from '../components/DateNav.jsx';
import Modal from '../components/Modal.jsx';
import CustomerForm from '../components/CustomerForm.jsx';
import { MoneyLines } from '../components/Money.jsx';

function TxForm({ initial, onSubmit, submitLabel, autoFocus, customer }) {
  const { parser, config } = useAuth();
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const parsed = parser.parseAmountText(form.amount);
  // Nếu gõ kèm đơn vị (yên, ¥, k, tr...) thì tự chọn loại tiền theo đơn vị
  const currency = parsed?.currency || form.currency;
  const final = parsed ? applyFormula(parsed.amount, form.type, currency, customer, config) : null;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!parsed) return setError('Vui lòng nhập số tiền hợp lệ.');
    setBusy(true);
    try {
      await onSubmit({ type: form.type, note: form.note, amount: parsed.amount, currency });
      setForm({ ...form, amount: '', note: '' });
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit}>
      <div className="btn-group w-100 mb-2" role="group">
        {['thu', 'chi'].map((t) => (
          <button key={t} type="button" onClick={() => setForm({ ...form, type: t })}
            className={`btn ${form.type === t ? (t === 'thu' ? 'btn-success' : 'btn-danger') : 'btn-outline-secondary'}`}>
            {t === 'thu' ? 'Thu (nhận tiền)' : 'Chi (trả tiền)'}
          </button>
        ))}
      </div>
      <div className="btn-group w-100 mb-2" role="group">
        {CURRENCIES.map((c) => (
          <button key={c} type="button" onClick={() => setForm({ ...form, currency: c })}
            className={`btn btn-sm ${currency === c ? 'btn-primary' : 'btn-outline-secondary'}`}>
            {c === 'VND' ? 'Tiền Việt (đ)' : 'Tiền Nhật (¥)'}
          </button>
        ))}
      </div>
      <div className="mb-2">
        <input className="form-control" inputMode="decimal" autoFocus={autoFocus}
          placeholder={currency === 'JPY' ? 'Nhập số tiền (vd: 5000, 1,2man)' : 'Nhập số tiền (vd: 1.500.000, 200k, 1,5tr)'}
          value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        {form.amount && (
          <div className="form-text">{!parsed ? 'Số tiền không hợp lệ' : final.percent
              ? <>= {money(parsed.amount, currency)} {pctLabel(final.percent)} → <b>{money(final.amount, currency)}</b></>
              : `= ${money(parsed.amount, currency)}`}</div>
        )}
      </div>
      <div className="mb-2">
        <input className="form-control" placeholder="Ghi chú (không bắt buộc)" value={form.note}
          onChange={(e) => setForm({ ...form, note: e.target.value })} />
      </div>
      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      <button className="btn btn-primary w-100" disabled={busy}>{submitLabel}</button>
    </form>
  );
}

// Dòng nhỏ "gốc 1.000.000 đ −5%" khi giao dịch có áp công thức
const Base = ({ tx }) => (tx.percent
  ? <div className="small text-muted fw-normal">gốc {money(tx.base_amount, tx.currency)} {pctLabel(tx.percent)}</div>
  : null);

const pick = (totals, key) => Object.fromEntries(CURRENCIES.map((c) => [c, totals?.[c]?.[key] || 0]));
const diff = (a, b) => Object.fromEntries(CURRENCIES.map((c) => [c, (a[c] || 0) - (b[c] || 0)]));

export default function CustomerDetail() {
  const { customerId, date: dateParam } = useParams();
  const date = dateParam || today();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editTx, setEditTx] = useState(null);
  const [editCustomer, setEditCustomer] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      setData(await api(`/customers/${customerId}/transactions?date=${date}`));
    } catch (e) {
      if (e.status === 404) navigate('/', { replace: true });
      else setError(e.message);
    }
  }, [customerId, date, navigate]);

  useEffect(() => { load(); }, [load]);

  const addTx = async (form) => {
    await api('/transactions', { method: 'POST', body: { ...form, customerId: Number(customerId), date } });
    load();
  };

  const updateTx = async (form) => {
    await api(`/transactions/${editTx.id}`, { method: 'PUT', body: { ...form, date: editTx.date } });
    setEditTx(null);
    load();
  };

  const deleteTx = async (tx) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa giao dịch ${tx.type} ${money(tx.amount, tx.currency)}?`)) return;
    try {
      await api(`/transactions/${tx.id}`, { method: 'DELETE', body: {} });
      load();
    } catch (e) { setError(e.message); }
  };

  const saveCustomer = async (form) => {
    await api(`/customers/${customerId}`, { method: 'PUT', body: form });
    setEditCustomer(false);
    load();
  };

  if (!data) {
    return error
      ? <div className="alert alert-danger">{error}</div>
      : <div className="text-center p-4"><div className="spinner-border text-primary" /></div>;
  }

  const { customer, day, history, totals } = data;
  const dayThu = pick(totals, 'day_thu'), dayChi = pick(totals, 'day_chi');
  const allThu = pick(totals, 'all_thu'), allChi = pick(totals, 'all_chi');

  const Row = ({ label, values, cls = '', bold, convert }) => (
    <li className={`list-group-item d-flex justify-content-between gap-2 ${bold ? 'fw-semibold' : ''}`}>
      <span>{label}</span><span className="text-end"><MoneyLines values={values} className={cls} showZero convert={convert} /></span>
    </li>
  );

  return (
    <>
      <nav className="mb-2 small"><Link to={`/?date=${date}`}>← Danh sách khách hàng</Link></nav>

      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <h4 className="mb-0">{customer.name}</h4>
          <div className="text-muted small">
            {[customer.currency === 'JPY' ? 'Mặc định: Tiền Nhật (¥)' : 'Mặc định: Tiền Việt (đ)', customer.phone, customer.note].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button className="btn btn-sm btn-outline-secondary" onClick={() => setEditCustomer(true)}>Sửa thông tin</button>
      </div>

      <div className="mb-3"><DateNav date={date} onChange={(d) => navigate(`/customers/${customerId}/${d}`)} /></div>

      {error && <div className="alert alert-danger py-2">{error}</div>}

      <div className="row g-3">
        <div className="col-lg-4">
          <div className="card mb-3">
            <div className="card-header fw-semibold">Nhập giao dịch</div>
            <div className="card-body">
              <TxForm key={customer.id} initial={{ type: 'thu', amount: '', note: '', currency: customer.currency }}
                onSubmit={addTx} submitLabel="Lưu lại" autoFocus customer={customer} />
            </div>
          </div>
          <div className="card">
            <div className="card-header fw-semibold">Tổng kết</div>
            <ul className="list-group list-group-flush">
              <Row label="Thu trong ngày" values={dayThu} cls="amount-thu" />
              <Row label="Chi trong ngày" values={dayChi} cls="amount-chi" />
              <Row label="Tổng ngày" values={diff(dayThu, dayChi)} bold convert />
              <Row label="Tổng thu (tất cả)" values={allThu} cls="amount-thu" />
              <Row label="Tổng chi (tất cả)" values={allChi} cls="amount-chi" />
              <Row label="Số dư tất cả" values={diff(allThu, allChi)} bold convert />
            </ul>
          </div>
        </div>

        <div className="col-lg-8">
          <div className="card mb-3">
            <div className="card-header fw-semibold">Giao dịch ngày {viDate(date)}</div>
            {day.length === 0 ? (
              <div className="card-body text-muted">Chưa có giao dịch trong ngày.</div>
            ) : (
              <div className="table-responsive">
                <table className="table mb-0">
                  <tbody>
                    {day.map((tx) => (
                      <tr key={tx.id}>
                        <td style={{ width: 60 }}><span className={`badge ${tx.type === 'thu' ? 'bg-success' : 'bg-danger'}`}>{tx.type === 'thu' ? 'Thu' : 'Chi'}</span></td>
                        <td className={`text-end fw-semibold text-nowrap amount-${tx.type}`}>{money(tx.amount, tx.currency)}<Base tx={tx} /></td>
                        <td>{tx.note}</td>
                        <td className="text-end text-nowrap">
                          <button className="btn btn-sm btn-outline-secondary me-1" onClick={() => setEditTx(tx)}>Sửa</button>
                          <button className="btn btn-sm btn-outline-danger" onClick={() => deleteTx(tx)}>Xóa</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header fw-semibold">Lịch sử giao dịch</div>
            {history.length === 0 ? (
              <div className="card-body text-muted">Chưa có giao dịch nào.</div>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead className="table-light"><tr><th>Ngày</th><th>Loại</th><th className="text-end">Số tiền</th><th>Ghi chú</th></tr></thead>
                  <tbody>
                    {history.map((tx) => (
                      <tr key={tx.id} className={tx.date === date ? 'table-warning' : ''}>
                        <td className="text-nowrap"><Link to={`/customers/${customerId}/${tx.date}`}>{tx.date.split('-').reverse().join('/')}</Link></td>
                        <td>{tx.type === 'thu' ? 'Thu' : 'Chi'}</td>
                        <td className={`text-end text-nowrap amount-${tx.type}`}>{money(tx.amount, tx.currency)}<Base tx={tx} /></td>
                        <td>{tx.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {history.length >= 200 && <div className="card-footer small text-muted">Hiển thị 200 giao dịch gần nhất. Xem đầy đủ ở mục Báo cáo.</div>}
          </div>
        </div>
      </div>

      {editTx && (
        <Modal title="Sửa giao dịch" onClose={() => setEditTx(null)}>
          <TxForm initial={{ type: editTx.type, amount: String(editTx.base_amount ?? editTx.amount), note: editTx.note, currency: editTx.currency }}
            onSubmit={updateTx} submitLabel="Lưu lại" autoFocus customer={data.customer} />
        </Modal>
      )}
      {editCustomer && <CustomerForm initial={customer} onSave={saveCustomer} onClose={() => setEditCustomer(false)} />}
    </>
  );
}
