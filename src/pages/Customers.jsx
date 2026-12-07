import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { today } from '../format.js';

const format = (value) => new Intl.NumberFormat('vi-VN').format(Math.round(value || 0));
const money = (value, currency) => currency === 'JPY' ? `¥${format(value)}` : `${format(value)} đ`;
const shortMoney = (value, currency) => {
  const amount = Math.round(Number(value) || 0);
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  const compact = (number, suffix) => `${sign}${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(number)}${suffix}`;
  if (currency === 'JPY' && abs >= 10_000) return `¥${compact(abs / 10_000, '万')}`;
  if (abs >= 1_000_000) return compact(abs / 1_000_000, 'tr');
  if (abs >= 1_000) return compact(abs / 1_000, 'k');
  return money(amount, currency);
};
const Money = ({ value, currency }) => <span title={money(value, currency)}>{shortMoney(value, currency)}</span>;
const customerShareKey = (customer) => `${customer.currency}|${customer.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi')}`;
const childHiddenKey = (customer) => `${String(customer.owner || '').toLowerCase()}|${customerShareKey(customer)}`;

export default function Customers() {
  const { user } = useAuth();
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
  const [expanded, setExpanded] = useState('');
  const [sharing, setSharing] = useState(null);
  const [showChildAccounts, setShowChildAccounts] = useState(true);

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
  useEffect(() => { api('/history-sharing').then(setSharing).catch(() => {}); }, []);

  const customers = useMemo(() => {
    const grouped = new Map();
    for (const item of history || []) {
      const key = `${item.owner_username || ''}|${item.currency}|${item.customer_name.trim().toLowerCase()}`;
      const current = grouped.get(key) || { key, name: item.customer_name, currency: item.currency, owner: item.owner_username, canEdit: item.can_edit !== false, count: 0, stake: 0, paid: 0, payout: 0, profit: 0, pending: 0, latestDate: item.calculation_date, orders: [] };
      current.count += 1;
      current.stake += Number(item.stake) || 0;
      current.paid += Number(item.paid) || 0;
      current.payout += Number(item.payout) || 0;
      current.profit += Number(item.profit) || 0;
      if (item.status !== 'settled') current.pending += 1;
      if (item.calculation_date > current.latestDate) current.latestDate = item.calculation_date;
      current.orders.push(item);
      grouped.set(key, current);
    }
    const q = query.trim().toLowerCase();
    return [...grouped.values()].filter((item) => (showChildAccounts || item.canEdit)
      && (item.canEdit || !(sharing?.hiddenCustomers || []).includes(childHiddenKey(item)))
      && (!q || item.name.toLowerCase().includes(q) || item.owner?.toLowerCase().includes(q)));
  }, [history, query, showChildAccounts, sharing]);

  const toggleShare = async (customer) => {
    const key = customerShareKey(customer);
    const shared = !(sharing?.customers || []).includes(key);
    try {
      const saved = await api('/history-sharing/customer', { method: 'PUT', body: { customerName: customer.name, currency: customer.currency, shared } });
      setSharing((current) => ({ ...current, ...saved }));
    } catch (e) { setError(e.message); }
  };
  const hideChildCustomer = async (customer) => {
    try {
      const saved = await api('/history-sharing/hidden-customer', { method: 'PUT', body: { ownerUsername: customer.owner, customerName: customer.name, currency: customer.currency, hidden: true } });
      setSharing((current) => ({ ...current, ...saved }));
      if (expanded === customer.key) setExpanded('');
    } catch (e) { setError(e.message); }
  };
  const restoreHiddenCustomers = async () => {
    try {
      const saved = await api('/history-sharing/hidden-customer', { method: 'PUT', body: { clearAll: true } });
      setSharing((current) => ({ ...current, ...saved }));
    } catch (e) { setError(e.message); }
  };

  const removeOrder = async (order) => {
    if (!window.confirm(`Xóa đơn ngày ${new Date(`${order.calculation_date}T00:00:00`).toLocaleDateString('vi-VN')} của "${order.customer_name}"?`)) return;
    try { await api(`/calculation-history/${order.id}`, { method: 'DELETE', body: {} }); await load(); }
    catch (e) { setError(e.message); }
  };
  const removeCustomer = async (customer) => {
    if (!window.confirm(`Xóa khách hàng "${customer.name}" và TOÀN BỘ lịch sử tính tiền của khách này? Thao tác này không thể hoàn tác.`)) return;
    try {
      await api('/calculation-history/customer/all', { method: 'DELETE', body: { customerName: customer.name, currency: customer.currency } });
      if (expanded === customer.key) setExpanded('');
      await load();
    } catch (e) { setError(e.message); }
  };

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
      {sharing?.hasChildren && <button className="btn btn-sm btn-outline-secondary" onClick={() => setShowChildAccounts((value) => !value)}>{showChildAccounts ? 'Ẩn TK con' : 'Hiện TK con'}</button>}
      {sharing?.hasChildren && sharing.hiddenCustomers?.length > 0 && <button className="btn btn-sm btn-outline-secondary" onClick={restoreHiddenCustomers}>Hiện khách đã ẩn ({sharing.hiddenCustomers.length})</button>}
    </div>
    {error && <div className="alert alert-danger py-2">{error}</div>}
    {history === null ? <div className="text-center p-4"><div className="spinner-border text-primary" /></div> : !customers.length ? <div className="alert alert-light border text-center">Chưa có khách hàng được lưu từ trang Tính tiền trong tháng này.</div> : <>
      <div className="table-responsive bg-white border rounded"><table className="table table-hover align-middle mb-0 customer-table">
        <thead className="table-light"><tr><th>Khách hàng</th><th className="customer-status-heading" title="Trạng thái">TT</th><th className="text-end">Tiền đơn</th><th className="text-end">Đã thanh toán</th><th className="text-end">Tiền còn thiếu</th><th className="text-end">Tiền trả</th><th className="text-end">Lãi / lỗ</th><th /></tr></thead>
        <tbody>{customers.map((item) => <Fragment key={item.key}><tr className="customer-row" onDoubleClick={() => setExpanded(expanded === item.key ? '' : item.key)} title="Nhấp đúp để xem lịch sử">
          <td className="customer-name-cell"><div className="fw-semibold">{item.name} <span className={`badge ${item.currency === 'JPY' ? 'text-bg-danger' : 'text-bg-primary'}`}>{item.currency === 'JPY' ? '¥ JPY' : '₫ VND'}</span></div><div className="customer-row-meta"><span>{new Date(`${item.latestDate}T00:00:00`).toLocaleDateString('vi-VN')}</span>{item.count > 1 && <span>· {item.count} đơn</span>}</div>{!item.canEdit && <div className="small text-info">Tài khoản: {item.owner}</div>}</td>
          <td className="customer-status-cell" data-label="Trạng thái"><span className={`customer-status-bar ${item.pending ? 'is-pending' : 'is-settled'}`} role="img" aria-label={item.pending ? `Đang tính, ${item.pending} đơn` : 'Đã tính xong'} title={item.pending ? `Đang tính · ${item.pending} đơn` : 'Đã tính xong'} /></td>
          <td className="text-end fw-semibold" data-label="Tiền đơn"><Money value={item.stake} currency={item.currency} /></td><td className="text-end customer-mobile-optional" data-label="Đã trả"><Money value={item.paid} currency={item.currency} /></td>
          <td className={`text-end fw-semibold ${item.stake - item.paid > 0 ? 'text-danger' : 'text-primary'}`} data-label="Còn thiếu"><Money value={item.stake - item.paid} currency={item.currency} /></td>
          <td className="text-end customer-mobile-optional" data-label="Tiền trả">{item.pending ? '—' : <Money value={item.payout} currency={item.currency} />}</td>
          <td className={`text-end fw-semibold ${item.pending ? 'text-secondary' : item.profit >= 0 ? 'text-primary' : 'text-danger'}`} data-label="Lãi / lỗ">{item.pending ? 'Chờ' : <>{item.profit >= 0 ? '+' : '-'}<Money value={Math.abs(item.profit)} currency={item.currency} /></>}</td>
          <td className="text-end customer-actions-cell"><div className="customer-row-actions"><button className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => setExpanded(expanded === item.key ? '' : item.key)}>{expanded === item.key ? 'Đóng' : 'Xem'}</button><Link className="btn btn-sm btn-outline-primary text-nowrap" to={`${item.currency === 'JPY' ? '/tien-nhat' : '/don-hang'}?date=${calculationDate}`}>Tính tiền</Link>{!item.canEdit && <button className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => hideChildCustomer(item)}>Ẩn khách</button>}{item.canEdit && sharing?.parentUsername && sharing.mode !== 'all' && <button className={`btn btn-sm text-nowrap ${(sharing.customers || []).includes(customerShareKey(item)) ? 'btn-success' : 'btn-outline-success'}`} onClick={() => toggleShare(item)}>{(sharing.customers || []).includes(customerShareKey(item)) ? 'Đã chia sẻ' : 'Chia sẻ'}</button>}{item.canEdit && <button className="btn btn-sm btn-outline-danger text-nowrap" onClick={() => removeCustomer(item)}>Xóa</button>}</div></td>
        </tr>{expanded === item.key && <tr className="customer-orders-row"><td colSpan="8"><div className="customer-month-orders"><div className="customer-month-orders-title">Lịch sử tháng {String(monthNumber).padStart(2, '0')}/{year}</div>{item.orders.map((order) => <div className="customer-order-line" key={order.id}><div><strong>{new Date(`${order.calculation_date}T00:00:00`).toLocaleDateString('vi-VN')}</strong><span className={`customer-order-state ${order.status === 'settled' ? 'is-settled' : 'is-pending'}`}>{order.status === 'settled' ? 'Đã tính' : 'Chờ kết quả'}</span><div className="small text-secondary">Tiền đơn: <Money value={order.stake} currency={order.currency} /> · Đã trả: <Money value={order.paid} currency={order.currency} /></div></div><div className="d-flex gap-1"><Link className="btn btn-sm btn-outline-primary" to={`${order.currency === 'JPY' ? '/tien-nhat' : '/don-hang'}?date=${order.calculation_date}&historyId=${encodeURIComponent(order.id)}`}>Mở</Link>{order.can_edit !== false && <button className="btn btn-sm btn-outline-danger" onClick={() => removeOrder(order)}>Xóa</button>}</div></div>)}</div></td></tr>}</Fragment>)}</tbody>
      </table></div>
      <div className="row g-2 mt-2">{Object.entries(totals).map(([currency, total]) => <div className="col-md-6" key={currency}><div className="card"><div className="card-body py-2 d-flex flex-wrap justify-content-between gap-2"><strong>Tổng {currency === 'JPY' ? '¥ JPY' : '₫ VND'}</strong><span>Tiền đơn: <b>{money(total.stake, currency)}</b></span><span>Đã trả: <b>{money(total.paid, currency)}</b></span><span>Còn thiếu: <b className={total.stake - total.paid > 0 ? 'text-danger' : 'text-primary'}>{money(total.stake - total.paid, currency)}</b></span></div></div></div>)}</div>
    </>}
  </>;
}
