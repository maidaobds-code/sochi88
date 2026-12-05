import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { today } from '../format.js';

const format = (value) => new Intl.NumberFormat('vi-VN').format(Math.round(value || 0));
const money = (value, currency) => currency === 'JPY' ? `¥${format(value)}` : `${format(value)} đ`;

export default function Customers() {
  const [params, setParams] = useSearchParams();
  const requestedMonth = params.get('month') || params.get('date')?.slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(requestedMonth || '') ? requestedMonth : today().slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  const from = `${month}-01`;
  const to = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`;
  const calculationDate = today().startsWith(`${month}-`) ? today() : from;
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError('');
      const result = await api(`/calculation-history?from=${from}&to=${to}&_=${Date.now()}`);
      setHistory(result.history || []);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [from, to]);

  useEffect(() => {
    load();
    const refresh = () => load();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  const customers = useMemo(() => {
    const grouped = new Map();
    for (const item of history || []) {
      const key = `${item.owner_username || ''}|${item.currency}|${item.customer_name.trim().toLowerCase()}`;
      const current = grouped.get(key) || { key, name: item.customer_name, currency: item.currency, owner: item.owner_username, canEdit: item.can_edit !== false, count: 0, stake: 0, paid: 0, payout: 0, profit: 0, pending: 0, latestDate: item.calculation_date };
      current.count += 1;
      current.stake += Number(item.stake) || 0;
      current.paid += Number(item.paid) || 0;
      current.payout += Number(item.payout) || 0;
      current.profit += Number(item.profit) || 0;
      if (item.status !== 'settled') current.pending += 1;
      if (item.calculation_date > current.latestDate) current.latestDate = item.calculation_date;
      grouped.set(key, current);
    }
    const q = query.trim().toLowerCase();
    return [...grouped.values()].filter((item) => !q || item.name.toLowerCase().includes(q) || item.owner?.toLowerCase().includes(q));
  }, [history, query]);

  const totals = useMemo(() => customers.reduce((all, item) => {
    const total = all[item.currency] ||= { stake: 0, paid: 0 };
    total.stake += item.stake;
    total.paid += item.paid;
    return all;
  }, {}), [customers]);

  return <>
    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
      <div><h4 className="mb-0">Khách hàng tính tiền</h4><div className="small text-secondary">Tự động lấy từ các đơn đã lưu trên trang Tính tiền.</div></div>
      <button className="btn btn-sm btn-outline-primary" onClick={load} disabled={loading}>{loading ? 'Đang đồng bộ…' : '↻ Đồng bộ'}</button>
    </div>
    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
      <div className="d-flex align-items-center gap-2">
        <label className="small text-secondary text-nowrap" htmlFor="customer-month">Tháng</label>
        <input id="customer-month" type="month" className="form-control form-control-sm" style={{ width: 150 }}
          value={month} onChange={(e) => e.target.value && setParams({ month: e.target.value })} />
      </div>
      <input className="form-control form-control-sm" style={{ maxWidth: 280 }} placeholder="Tìm tên khách hoặc tài khoản..." value={query} onChange={(e) => setQuery(e.target.value)} />
    </div>
    {error && <div className="alert alert-danger py-2">{error}</div>}
    {history === null ? <div className="text-center p-4"><div className="spinner-border text-primary" /></div> : !customers.length ? <div className="alert alert-light border text-center">Chưa có khách hàng được lưu từ trang Tính tiền trong tháng này.</div> : <>
      <div className="table-responsive bg-white border rounded"><table className="table table-hover align-middle mb-0">
        <thead className="table-light"><tr><th>Khách hàng</th><th className="customer-status-heading" title="Trạng thái">TT</th><th className="text-end">Tiền đơn</th><th className="text-end">Đã thanh toán</th><th className="text-end">Tiền còn thiếu</th><th className="text-end">Tiền trả</th><th className="text-end">Lãi / lỗ</th><th /></tr></thead>
        <tbody>{customers.map((item) => <tr key={item.key}>
          <td><div className="fw-semibold">{item.name} <span className={`badge ${item.currency === 'JPY' ? 'text-bg-danger' : 'text-bg-primary'}`}>{item.currency === 'JPY' ? '¥ JPY' : '₫ VND'}</span></div><div className="customer-row-meta"><span>{new Date(`${item.latestDate}T00:00:00`).toLocaleDateString('vi-VN')}</span>{item.count > 1 && <span>· {item.count} đơn</span>}</div>{!item.canEdit && <div className="small text-info">Tài khoản: {item.owner}</div>}</td>
          <td className="customer-status-cell"><span className={`customer-status-bar ${item.pending ? 'is-pending' : 'is-settled'}`} role="img" aria-label={item.pending ? `Đang tính, ${item.pending} đơn` : 'Đã tính xong'} title={item.pending ? `Đang tính · ${item.pending} đơn` : 'Đã tính xong'} /></td>
          <td className="text-end fw-semibold">{money(item.stake, item.currency)}</td><td className="text-end">{money(item.paid, item.currency)}</td>
          <td className={`text-end fw-semibold ${item.stake - item.paid > 0 ? 'text-danger' : 'text-primary'}`}>{money(item.stake - item.paid, item.currency)}</td>
          <td className="text-end">{item.pending ? '—' : money(item.payout, item.currency)}</td>
          <td className={`text-end fw-semibold ${item.pending ? 'text-secondary' : item.profit >= 0 ? 'text-primary' : 'text-danger'}`}>{item.pending ? 'Chờ kết quả' : `${item.profit >= 0 ? '+' : '-'}${money(Math.abs(item.profit), item.currency)}`}</td>
          <td className="text-end"><Link className="btn btn-sm btn-outline-primary text-nowrap" to={`${item.currency === 'JPY' ? '/tien-nhat' : '/don-hang'}?date=${calculationDate}`}>Mở tính tiền</Link></td>
        </tr>)}</tbody>
      </table></div>
      <div className="row g-2 mt-2">{Object.entries(totals).map(([currency, total]) => <div className="col-md-6" key={currency}><div className="card"><div className="card-body py-2 d-flex flex-wrap justify-content-between gap-2"><strong>Tổng {currency === 'JPY' ? '¥ JPY' : '₫ VND'}</strong><span>Tiền đơn: <b>{money(total.stake, currency)}</b></span><span>Đã trả: <b>{money(total.paid, currency)}</b></span><span>Còn thiếu: <b className={total.stake - total.paid > 0 ? 'text-danger' : 'text-primary'}>{money(total.stake - total.paid, currency)}</b></span></div></div></div>)}</div>
    </>}
  </>;
}
