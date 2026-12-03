import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { CURRENCIES, today } from '../format.js';
import DateNav from '../components/DateNav.jsx';
import CustomerForm from '../components/CustomerForm.jsx';
import { MoneyLines } from '../components/Money.jsx';

const pick = (sums, key) => Object.fromEntries(CURRENCIES.map((c) => [c, sums?.[c]?.[key] || 0]));

export default function Customers() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const date = params.get('date') || today();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      setError('');
      setData(await api(`/customers?date=${date}`));
    } catch (e) { setError(e.message); }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.customers || []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q));
  }, [data, query]);

  const totals = useMemo(() => {
    const t = { day_thu: {}, day_chi: {}, balance: {} };
    for (const c of list) for (const k of Object.keys(t)) for (const cur of CURRENCIES) {
      t[k][cur] = (t[k][cur] || 0) + (c.sums?.[cur]?.[k] || 0);
    }
    return t;
  }, [list]);

  const save = async (form) => {
    if (form.id) await api(`/customers/${form.id}`, { method: 'PUT', body: form });
    else await api('/customers', { method: 'POST', body: form });
    setEditing(null);
    load();
  };

  const remove = async (c) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa khách hàng: ${c.name}?\nToàn bộ giao dịch của khách sẽ bị xóa vĩnh viễn.`)) return;
    try {
      await api(`/customers/${c.id}`, { method: 'DELETE', body: {} });
      load();
    } catch (e) { setError(e.message); }
  };

  return (
    <>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <h4 className="mb-0">Khách hàng</h4>
        <div className="d-flex gap-2">
          <Link className="btn btn-success btn-sm" to={`/nhap-tin?date=${date}`}>Nhập tin</Link>
          <button className="btn btn-primary btn-sm" onClick={() => setEditing({})}>+ Thêm khách hàng</button>
        </div>
      </div>

      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <DateNav date={date} onChange={(d) => setParams({ date: d })} />
        <input className="form-control form-control-sm" style={{ maxWidth: 240 }} placeholder="Tìm theo tên, số điện thoại..."
          value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}

      {!data ? (
        <div className="text-center p-4"><div className="spinner-border text-primary" /></div>
      ) : list.length === 0 ? (
        <div className="alert alert-light border text-center">
          {data.customers.length ? 'Không có khách hàng phù hợp.' : 'Chưa có khách hàng nào!! Bấm "Thêm khách hàng" hoặc "Nhập tin" để bắt đầu.'}
        </div>
      ) : (
        <div className="table-responsive bg-white border rounded">
          <table className="table table-hover mb-0">
            <thead className="table-light">
              <tr>
                <th>Tên khách hàng</th>
                <th className="text-end">Thu trong ngày</th>
                <th className="text-end">Chi trong ngày</th>
                <th className="text-end" title="Tổng thu − tổng chi tính đến hết ngày đang chọn">Số dư lũy kế</th>
                <th className="no-print" style={{ width: 110 }} />
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="customer-row" onClick={() => navigate(`/customers/${c.id}/${date}`)}>
                  <td>
                    <div className="fw-semibold">{c.name} <span className="badge text-bg-light border fw-normal">{c.currency === 'JPY' ? '¥' : 'đ'}</span></div>
                    {c.phone && <div className="small text-muted">{c.phone}</div>}
                  </td>
                  <td className="text-end"><MoneyLines values={pick(c.sums, 'day_thu')} className="amount-thu" /></td>
                  <td className="text-end"><MoneyLines values={pick(c.sums, 'day_chi')} className="amount-chi" /></td>
                  <td className="text-end fw-semibold"><MoneyLines values={pick(c.sums, 'balance')} showZero zeroCurrency={c.currency} /></td>
                  <td className="text-end no-print" onClick={(e) => e.stopPropagation()}>
                    <button className="btn btn-sm btn-outline-secondary me-1" onClick={() => setEditing(c)}>Sửa</button>
                    <button className="btn btn-sm btn-outline-danger" onClick={() => remove(c)}>Xóa</button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="table-light fw-semibold">
              <tr>
                <td>Tổng ({list.length} khách)</td>
                <td className="text-end"><MoneyLines values={totals.day_thu} className="amount-thu" showZero convert /></td>
                <td className="text-end"><MoneyLines values={totals.day_chi} className="amount-chi" showZero convert /></td>
                <td className="text-end"><MoneyLines values={totals.balance} showZero convert /></td>
                <td className="no-print" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {editing && <CustomerForm initial={editing} onSave={save} onClose={() => setEditing(null)} />}
    </>
  );
}
