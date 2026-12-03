import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { extractCustomer } from '../shared/order.js';

const format = (value) => new Intl.NumberFormat('vi-VN').format(Math.round(value || 0));
const parseMoney = (raw, currency) => {
  const value = String(raw || '').trim().toLowerCase().replace(/đ|vnd/g, '');
  const match = value.match(/^(\d+(?:[.,]\d+)?)\s*(k|nghìn|ngàn|tr|triệu|man|m|万|sen|s|千|yên|yen|jpy|円)?$/i);
  if (!match) return NaN;
  const number = Number(match[1].replace(',', '.'));
  const unit = match[2]?.toLowerCase();
  if (currency === 'JPY' && ['k', 'nghìn', 'ngàn', 'tr', 'triệu'].includes(unit)) return NaN;
  if (currency === 'VND' && ['man', 'm', '万', 'sen', 's', '千', 'yên', 'yen', 'jpy', '円'].includes(unit)) return NaN;
  const mult = ['tr', 'triệu'].includes(unit) ? 1_000_000
    : ['man', 'm', '万'].includes(unit) ? 10_000
      : ['k', 'nghìn', 'ngàn', 'sen', 's', '千'].includes(unit) ? 1_000 : 1;
  return Math.round(number * mult);
};

function parseLines(input, types, currency) {
  const { name, body } = extractCustomer(input);
  const aliases = new Map(types.flatMap((type) => type.aliases.map((alias) => [alias.toLowerCase(), type])));
  const sourceLines = body.split(/\n/).map((raw) => raw.trim()).filter(Boolean);
  let paid = null;
  let paymentError = '';
  if (sourceLines.length) {
    const last = sourceLines[sourceLines.length - 1];
    const paymentMatch = last.match(/^(?:tt|trả|tra|đã\s*trả|da\s*tra|paid|thanh\s*toán|thanh\s*toan)\s*:?\s*(.+)$/i);
    const onlyMoney = /^\d+(?:[.,]\d+)?\s*(?:k|nghìn|ngàn|tr|triệu|man|m|万|sen|s|千|yên|yen|jpy|円)?$/i.test(last);
    if (paymentMatch || onlyMoney) {
      const rawAmount = paymentMatch ? paymentMatch[1] : last;
      paid = parseMoney(rawAmount, currency);
      if (!Number.isFinite(paid) || paid < 0) paymentError = 'Tiền khách thanh toán ở dòng cuối không hợp lệ';
      sourceLines.pop();
    }
  }
  const rows = sourceLines.flatMap((raw, lineIndex) => {
    const parts = raw.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return null;
    const type = aliases.get(parts[0].toLowerCase());
    if (!type) return [{ index: `${lineIndex}-0`, raw, error: `Không nhận ra mục "${parts[0]}"` }];
    const values = parts.slice(1);
    if (!values.length) return [{ index: `${lineIndex}-0`, raw, error: `Sau ${parts[0]} cần nhập số và tiền` }];
    const parsedRows = [];
    let pending = [];
    for (let i = 0; i < values.length; i += 1) {
      const token = values[i];
      const pureNumberToken = /^\d{2}(?:[-/,;+]\d{2})*$/u.test(token);
      const numbers = pureNumberToken ? token.split(/[-/,;+]+/) : [];
      const validNumbers = pureNumberToken && numbers.length === type.count;
      if (validNumbers) { pending.push({ token, numbers, position: i }); continue; }
      const amount = parseMoney(token, currency);
      if (Number.isFinite(amount) && amount > 0 && pending.length) {
        parsedRows.push(...pending.map((group) => ({ index: `${lineIndex}-${group.position}`, raw: `${parts[0]} ${group.token} ${token}`, type, numbers: group.numbers, amount })));
        pending = [];
      } else {
        parsedRows.push({ index: `${lineIndex}-${i}`, raw: `${parts[0]} ${token}`, error: pending.length ? `Số tiền "${token}" không hợp lệ` : `${type.label} cần đúng ${type.count} số, mỗi số có 2 chữ số` });
      }
    }
    if (pending.length) parsedRows.push({ index: `${lineIndex}-pending`, raw: `${parts[0]} ${pending.map((group) => group.token).join(' ')}`, error: 'Thiếu số tiền cho nhóm số này' });
    return parsedRows;
  }).filter(Boolean);
  return { customerName: name, rows, paid, paymentError };
}

function settle(row, drawn) {
  const pool = row.type.mode === 'special' ? drawn.filter((result) => /Đặc biệt/i.test(result.prize)) : drawn;
  const matches = row.numbers.map((number) => pool.filter((result) => result.value.endsWith(number)));
  let wins = 0;
  if (row.type.mode === 'combo') wins = matches.every((list) => list.length) ? 1 : 0;
  else if (row.type.mode === 'all') wins = matches[0].length;
  else wins = matches[0].length ? 1 : 0;
  return { ...row, charged: Math.round(row.amount * (row.type.fee ?? 1)), matches, wins, payout: row.amount * row.type.rate * wins };
}

export default function OrderLotteryCheck({ date, currency = 'VND' }) {
  const { config } = useAuth();
  const types = config.lottery.types;
  const [input, setInput] = useState(() => currency === 'JPY'
    ? 'Tanaka\nde 04 1man\nlo 24 5sen\nx2 04-24 2man\ntt 3.5man'
    : 'Anh Nam\nde 04 100k\nlo 24 20k\nx2 04-24 50k\ntt 170k');
  const [region, setRegion] = useState('Miền Bắc');
  const [station, setStation] = useState('Tất cả');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resultReady, setResultReady] = useState(false);
  const [history, setHistory] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [historyMsg, setHistoryMsg] = useState(null);
  const [autoSettling, setAutoSettling] = useState(false);

  const loadHistory = () => api(`/calculation-history?currency=${currency}`).then((result) => setHistory(result.history)).catch((e) => setHistoryMsg({ type: 'danger', text: e.message }));
  useEffect(() => { loadHistory(); }, [currency]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setResultReady(false);
    api(`/lottery?date=${date}`).then((result) => { if (active) { setData(result); setResultReady(result.date === date && !result.isFallback); } })
      .catch((e) => { if (active) { setData(null); setResultReady(false); setError(e.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [date]);

  const tables = useMemo(() => (data?.tables || []).filter((t) => region === 'Tất cả' || t.region === region), [data, region]);
  const stations = useMemo(() => [...new Set(tables.flatMap((t) => t.stations))], [tables]);
  useEffect(() => { if (station !== 'Tất cả' && !stations.includes(station)) setStation('Tất cả'); }, [stations, station]);
  const drawn = useMemo(() => tables.flatMap((table) => table.prizes.flatMap((prize) => prize.numbers
    .filter((n) => station === 'Tất cả' || n.station === station)
    .map((n) => ({ ...n, region: table.region, prize: prize.name })))), [tables, station]);
  const parsed = useMemo(() => parseLines(input, types, currency), [input, types, currency]);
  const rows = useMemo(() => parsed.rows.map((row) => row.error ? row : resultReady ? settle(row, drawn) : { ...row, charged: Math.round(row.amount * (row.type.fee ?? 1)), matches: [], wins: 0, payout: 0, pending: true }), [parsed.rows, drawn, resultReady]);
  const stake = rows.reduce((sum, row) => sum + (row.error ? 0 : row.charged), 0);
  const payout = rows.reduce((sum, row) => sum + (row.payout || 0), 0);
  const paid = Number.isFinite(parsed.paid) ? parsed.paid : 0;
  const debt = stake - paid;
  const profit = paid - payout;
  const saveHistory = async () => {
    setHistoryMsg(null);
    if (!parsed.customerName) return setHistoryMsg({ type: 'danger', text: 'Vui lòng nhập tên khách ở dòng đầu.' });
    const body = { customerName: parsed.customerName, date, currency, input, stake, paid, payout: resultReady ? payout : 0, profit: resultReady ? profit : 0, status: resultReady ? 'settled' : 'pending', region, station };
    try {
      await api(`/calculation-history${editingId ? `/${editingId}` : ''}`, { method: editingId ? 'PUT' : 'POST', body });
      setHistoryMsg({ type: 'success', text: editingId ? 'Đã cập nhật khách hàng.' : resultReady ? 'Đã lưu khách hàng và kết quả.' : 'Đã lưu khách hàng, đang chờ kết quả đúng ngày.' });
      setEditingId(null); loadHistory();
    } catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  };
  const editHistory = (item) => { setInput(item.input); setRegion(item.region || 'Miền Bắc'); setStation(item.station || 'Tất cả'); setEditingId(item.id); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const removeHistory = async (item) => {
    if (!window.confirm(`Xóa lịch sử của "${item.customer_name}"?`)) return;
    try { await api(`/calculation-history/${item.id}`, { method: 'DELETE', body: {} }); if (editingId === item.id) setEditingId(null); loadHistory(); }
    catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  };

  useEffect(() => {
    const pending = history.filter((item) => item.status === 'pending' && item.calculation_date === date);
    if (!resultReady || !data || !pending.length || autoSettling) return;
    let active = true;
    const run = async () => {
      setAutoSettling(true);
      try {
        for (const item of pending) {
          const itemParsed = parseLines(item.input, types, currency);
          const itemTables = (data.tables || []).filter((table) => !item.region || item.region === 'Tất cả' || table.region === item.region);
          const itemDrawn = itemTables.flatMap((table) => table.prizes.flatMap((prize) => prize.numbers
            .filter((number) => !item.station || item.station === 'Tất cả' || number.station === item.station)
            .map((number) => ({ ...number, region: table.region, prize: prize.name }))));
          const itemRows = itemParsed.rows.filter((row) => !row.error).map((row) => settle(row, itemDrawn));
          const itemStake = itemRows.reduce((sum, row) => sum + row.charged, 0);
          const itemPayout = itemRows.reduce((sum, row) => sum + row.payout, 0);
          const itemPaid = Number.isFinite(itemParsed.paid) ? itemParsed.paid : 0;
          await api(`/calculation-history/${item.id}`, { method: 'PUT', body: { customerName: itemParsed.customerName || item.customer_name, date: item.calculation_date, currency, input: item.input, stake: itemStake, paid: itemPaid, payout: itemPayout, profit: itemPaid - itemPayout, status: 'settled', region: item.region || 'Miền Bắc', station: item.station || 'Tất cả' } });
        }
        if (active) { setHistoryMsg({ type: 'success', text: `Đã tự động tính ${pending.length} khách hàng có kết quả.` }); loadHistory(); }
      } catch (e) { if (active) setHistoryMsg({ type: 'danger', text: e.message }); }
      finally { if (active) setAutoSettling(false); }
    };
    run();
    return () => { active = false; };
  }, [resultReady, data, history, date, currency, types]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="row g-3">
    <div className="col-lg-5"><div className="card"><div className="card-body">
      <h5>Nhập dữ liệu đơn</h5>
      <p className="small text-secondary mb-2">Dòng đầu là tên khách. Các số đứng liền trước một số tiền sẽ dùng chung số tiền đó, ví dụ <code>{currency === 'JPY' ? 'de 04 70 1m' : 'de 04 70 100k'}</code> nghĩa là mỗi số 04 và 70 đều có cùng tiền. Dòng cuối nhập tổng khách đã thanh toán.</p>
      <textarea className="form-control font-monospace" rows="11" value={input} onChange={(e) => setInput(e.target.value)} />
      <div className="small mt-2">Khách: {parsed.customerName ? <strong>{parsed.customerName}</strong> : <span className="text-danger">chưa có tên khách</span>}</div>
      <div className="small mt-1">Đã thanh toán: {parsed.paid === null ? <span className="text-danger">chưa nhập ở dòng cuối</span> : <strong>{currency === 'JPY' ? '¥' : ''}{format(paid)}{currency === 'VND' ? ' đ' : ''}</strong>}</div>
      {parsed.paymentError && <div className="small text-danger">{parsed.paymentError}</div>}
      <div className="d-flex flex-wrap gap-1 mt-2">{types.map((type) => <span className="badge text-bg-light border" key={type.key}>{type.label}: {type.aliases.join(', ')} · phế ×{type.fee ?? 1} · trả ×{type.rate}</span>)}</div>
      <div className="row g-2 mt-2"><label className="col-6 form-label">Miền<select className="form-select" value={region} onChange={(e) => setRegion(e.target.value)}><option>Tất cả</option><option>Miền Bắc</option><option>Miền Trung</option><option>Miền Nam</option></select></label><label className="col-6 form-label">Đài<select className="form-select" value={station} onChange={(e) => setStation(e.target.value)}><option>Tất cả</option>{stations.map((s) => <option key={s}>{s}</option>)}</select></label></div>
      {loading && <div className="small text-primary mt-2"><span className="spinner-border spinner-border-sm me-1" />Đang lấy kết quả…</div>}
      {error && <div className="alert alert-warning py-2 small mt-2 mb-0">{error}</div>}
    </div></div></div>
    <div className="col-lg-7">
      <div className="card mb-3"><div className="card-header d-flex justify-content-between"><strong>Kết quả tính tự động</strong><span className="text-secondary small">{date}</span></div><div className="table-responsive"><table className="table align-middle mb-0 calculation-table"><thead className="table-light"><tr><th>Mục</th><th>Số</th><th className="text-end">Tiền tính phế</th><th>Đối chứng</th><th className="text-end">Tiền trả</th></tr></thead><tbody>
        {!rows.length && <tr><td colSpan="5" className="text-center text-secondary py-4">Nhập dữ liệu để đối chứng.</td></tr>}
        {rows.map((row) => row.error ? <tr className="table-warning" key={row.index}><td colSpan="5"><span className="font-monospace">{row.raw}</span> — {row.error}</td></tr> : <tr className={row.wins ? 'table-success' : ''} key={row.index}>
          <td data-label="Mục"><strong>{row.type.label}</strong><div className="small text-secondary">phế ×{row.type.fee ?? 1} · trả ×{row.type.rate}</div></td><td data-label="Số" className="fw-bold fs-5">{row.numbers.join(' – ')}</td><td data-label="Tiền tính phế" className="text-end">{currency === 'JPY' ? '¥' : ''}{format(row.charged)}{currency === 'VND' ? ' đ' : ''}{row.type.fee !== 1 && <div className="small text-secondary">gốc {currency === 'JPY' ? '¥' : ''}{format(row.amount)}{currency === 'VND' ? ' đ' : ''}</div>}</td>
          <td data-label="Đối chứng">{row.pending ? <span className="badge text-bg-warning">Chờ đúng ngày</span> : row.wins ? <><span className="badge text-bg-success">Trúng{row.type.mode === 'all' ? ` ${row.wins} lần` : ''}</span><div className="small mt-1">{row.matches.flat().map((hit, i) => <div key={i}>{hit.station} · {hit.prize} · <strong>{hit.value}</strong></div>)}</div></> : <span className="badge text-bg-secondary">Không trúng</span>}</td><td data-label="Tiền trả" className="text-end fw-bold">{row.pending ? '—' : <>{currency === 'JPY' ? '¥' : ''}{format(row.payout)}{currency === 'VND' ? ' đ' : ''}</>}</td>
        </tr>)}</tbody></table></div></div>
      <div className="card"><div className="card-body settlement-summary">
        <div><span>Tổng tiền đơn</span><strong>{currency === 'JPY' ? '¥' : ''}{format(stake)}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>Khách đã thanh toán</span><strong>{currency === 'JPY' ? '¥' : ''}{format(paid)}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>{debt > 0 ? 'Khách còn thiếu' : debt < 0 ? 'Khách trả thừa' : 'Công nợ'}</span><strong className={debt > 0 ? 'text-danger' : 'text-primary'}>{currency === 'JPY' ? '¥' : ''}{format(Math.abs(debt))}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>Tiền phải trả khi trúng</span><strong className="text-success">{resultReady ? <>{currency === 'JPY' ? '¥' : ''}{format(payout)}{currency === 'VND' ? ' đ' : ''}</> : 'Chờ kết quả đúng ngày'}</strong></div>
        <div className="pt-2 border-top"><span className="fw-semibold">{resultReady ? (profit >= 0 ? 'Lãi' : 'Lỗ') : 'Lãi / lỗ'}</span><strong className={resultReady ? (profit >= 0 ? 'text-primary' : 'text-danger') : 'text-secondary'}>{resultReady ? <>{currency === 'JPY' ? '¥' : ''}{format(Math.abs(profit))}{currency === 'VND' ? ' đ' : ''}</> : '—'}</strong></div>
      </div></div>
      <div className="d-flex gap-2 mt-2"><button className="btn btn-primary" onClick={saveHistory}>{editingId ? 'Cập nhật khách hàng' : 'Lưu khách hàng'}</button>{editingId && <button className="btn btn-outline-secondary" onClick={() => setEditingId(null)}>Hủy sửa</button>}</div>
      {historyMsg && <div className={`alert alert-${historyMsg.type} py-2 small mt-2`}>{historyMsg.text}</div>}
      {data && <div className="small text-secondary mt-2">Đối chứng từ <a href={data.sourceUrl} target="_blank" rel="noreferrer">KQXS.vn</a>.</div>}
    </div>
    <div className="col-12"><div className="card mt-2"><div className="card-header d-flex justify-content-between fw-semibold"><span>Danh sách khách hàng</span>{autoSettling && <span className="small text-primary"><span className="spinner-border spinner-border-sm me-1" />Đang tự tính…</span>}</div><div className="table-responsive"><table className="table table-sm align-middle mb-0 history-table"><thead className="table-light"><tr><th>Ngày</th><th>Khách hàng</th><th>Trạng thái</th><th className="text-end">Tiền đơn</th><th className="text-end">Đã trả</th><th className="text-end">Lãi / lỗ</th><th /></tr></thead><tbody>
      {!history.length && <tr><td colSpan="7" className="text-center text-secondary py-3">Chưa có khách hàng đã lưu.</td></tr>}
      {history.map((item) => <tr key={item.id}><td>{new Date(`${item.calculation_date}T00:00:00`).toLocaleDateString('vi-VN')}</td><td className="fw-semibold">{item.customer_name}</td><td>{item.status === 'settled' ? <span className="badge text-bg-success">Đã tính</span> : <span className="badge text-bg-warning">Chờ kết quả</span>}</td><td className="text-end">{currency === 'JPY' ? '¥' : ''}{format(item.stake)}{currency === 'VND' ? ' đ' : ''}</td><td className="text-end">{currency === 'JPY' ? '¥' : ''}{format(item.paid)}{currency === 'VND' ? ' đ' : ''}</td><td className={`text-end fw-semibold ${item.status !== 'settled' ? 'text-secondary' : item.profit >= 0 ? 'text-primary' : 'text-danger'}`}>{item.status !== 'settled' ? '—' : <>{item.profit >= 0 ? '+' : '-'}{currency === 'JPY' ? '¥' : ''}{format(Math.abs(item.profit))}{currency === 'VND' ? ' đ' : ''}</>}</td><td className="text-end text-nowrap"><button className="btn btn-sm btn-outline-primary me-1" onClick={() => editHistory(item)}>Sửa</button><button className="btn btn-sm btn-outline-danger" onClick={() => removeHistory(item)}>Xóa</button></td></tr>)}
    </tbody></table></div></div></div>
  </div>;
}
