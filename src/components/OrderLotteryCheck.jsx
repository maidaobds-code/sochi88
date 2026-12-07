import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { extractCustomer } from '../shared/order.js';
import { isLotteryUpdateWindow, vietnamDate } from '../shared/lotterySchedule.js';
import { chargedAmount, isPointType, payoutAmount } from '../shared/lotteryCalc.js';

const format = (value) => new Intl.NumberFormat('vi-VN').format(Math.round(value || 0));
const REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];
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
const cloneTypes = (types) => types.map((type) => ({ ...type, aliases: [...type.aliases], pointPrice: { ...(type.pointPrice || {}) }, pointPayout: { ...(type.pointPayout || {}) } }));
const readFormula = (raw, fallback) => {
  try {
    const saved = JSON.parse(raw || '');
    if (!Array.isArray(saved)) return cloneTypes(fallback);
    return fallback.map((type) => {
      const item = saved.find((candidate) => candidate.key === type.key);
      if (!item) return { ...type };
      const pointPrice = { ...(type.pointPrice || {}), ...(item.pointPrice || {}) };
      const pointPayout = { ...(type.pointPayout || {}), ...(item.pointPayout || {}) };
      for (const currency of Object.keys(pointPrice)) {
        if (!item.pointPrice && item.fee !== undefined) pointPrice[currency] = item.fee;
        if (!item.pointPayout && item.rate !== undefined) pointPayout[currency] = item.rate;
      }
      return { ...type, fee: item.fee ?? type.fee, rate: item.rate ?? type.rate, pointPrice, pointPayout };
    });
  } catch { return cloneTypes(fallback); }
};
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pointSuffixRegex = (pointAliases = []) => pointAliases.length
  ? new RegExp(`(?:${[...pointAliases].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})$`, 'iu')
  : null;
const parsePoints = (raw, currency, pointAliases = []) => {
  let value = String(raw || '').trim().toLowerCase();
  const suffix = pointSuffixRegex(pointAliases);
  if (suffix) value = value.replace(suffix, '').trim();
  if (/^\d+(?:[.,]\d+)?$/.test(value)) return Number(value.replace(',', '.'));
  const legacyMoney = parseMoney(value, currency);
  return Number.isFinite(legacyMoney) ? legacyMoney / 1_000 : NaN;
};
function parseLines(input, types, currency, pointAliases = []) {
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
    if (isPointType(type)) {
      const content = raw.slice(raw.indexOf(parts[0]) + parts[0].length).trim();
      const suffix = pointSuffixRegex(pointAliases);
      const groups = content.split(/\s*(?:,|\||\.(?!\d)|\s{2,})\s*/).filter(Boolean).flatMap((group) => {
        const tokens = group.split(/\s+/).filter(Boolean);
        if (!suffix || tokens.length <= 2 || !tokens.some((token) => suffix.test(token))) return [group];
        const expanded = [];
        let pendingNumbers = [];
        for (const token of tokens) {
          if (suffix.test(token)) {
            if (!pendingNumbers.length) expanded.push(token);
            else expanded.push(...pendingNumbers.map((number) => `${number} ${token}`));
            pendingNumbers = [];
          } else pendingNumbers.push(token);
        }
        if (pendingNumbers.length) expanded.push(pendingNumbers.join(' '));
        return expanded;
      });
      return groups.map((group, groupIndex) => {
        const pair = group.trim().split(/\s+/);
        if (pair.length !== 2) return { index: `${lineIndex}-${groupIndex}`, raw: group, error: `Cần nhập theo cấu trúc số + điểm, ví dụ "24 20"` };
        const numberParts = pair[0].split(/[-/;+]+/);
        if (numberParts.length !== type.count || numberParts.some((number) => !/^\d{2}$/.test(number))) return { index: `${lineIndex}-${groupIndex}`, raw: group, error: `${type.label} cần đúng ${type.count} số, mỗi số có 2 chữ số` };
        const points = parsePoints(pair[1], currency, pointAliases);
        if (!Number.isFinite(points) || points <= 0) return { index: `${lineIndex}-${groupIndex}`, raw: group, error: `Số điểm "${pair[1]}" không hợp lệ` };
        return { index: `${lineIndex}-${groupIndex}`, raw: group, type, numbers: numberParts, amount: points };
      });
    }
    const values = parts.slice(1);
    if (!values.length) return [{ index: `${lineIndex}-0`, raw, error: `Sau ${parts[0]} cần nhập số và tiền` }];
    const parsedRows = [];
    let pending = [];
    for (let i = 0; i < values.length; i += 1) {
      const token = values[i];
      const pureNumberToken = /^\d{2}(?:[-/,;+]\d{2})*$/u.test(token);
      const numbers = pureNumberToken ? token.split(/[-/,;+]+/) : [];
      const validNumbers = pureNumberToken && numbers.length === type.count;
      // Riêng Lô dùng số trần làm số điểm, nên token cuối sau một nhóm số
      // phải được đọc là điểm ("lo 24 20" = số 24, 20 điểm), không phải số lô thứ hai.
      const finalPointToken = isPointType(type) && pending.length > 0 && i === values.length - 1;
      if (validNumbers && !finalPointToken) { pending.push({ token, numbers, position: i }); continue; }
      const amount = isPointType(type) ? parsePoints(token, currency, pointAliases) : parseMoney(token, currency);
      if (Number.isFinite(amount) && amount > 0 && pending.length) {
        parsedRows.push(...pending.map((group) => ({ index: `${lineIndex}-${group.position}`, raw: `${parts[0]} ${group.token} ${token}`, type, numbers: group.numbers, amount })));
        pending = [];
      } else {
        parsedRows.push({ index: `${lineIndex}-${i}`, raw: `${parts[0]} ${token}`, error: pending.length ? `${isPointType(type) ? 'Số điểm' : 'Số tiền'} "${token}" không hợp lệ` : `${type.label} cần đúng ${type.count} số, mỗi số có 2 chữ số` });
      }
    }
    if (pending.length) parsedRows.push({ index: `${lineIndex}-pending`, raw: `${parts[0]} ${pending.map((group) => group.token).join(' ')}`, error: 'Thiếu số tiền cho nhóm số này' });
    return parsedRows;
  }).filter(Boolean);
  return { customerName: name, rows, paid, paymentError };
}

function settle(row, drawn, currency) {
  const pool = row.type.mode === 'special' ? drawn.filter((result) => /Đặc biệt/i.test(result.prize))
    : row.type.mode === 'first' ? drawn.filter((result) => /Giải\s*nhất|^Nhất$/i.test(result.prize)) : drawn;
  const matches = row.numbers.map((number) => pool.filter((result) => result.value.endsWith(number)));
  let wins = 0;
  if (row.type.mode === 'combo') wins = matches.every((list) => list.length) ? 1 : 0;
  else if (row.type.mode === 'all') wins = matches[0].length;
  else wins = matches[0].length ? 1 : 0;
  return { ...row, charged: chargedAmount(row, currency), matches, wins, payout: payoutAmount(row, wins, currency) };
}

function hasCompleteResult(allTables, region, station = 'Tất cả') {
  const regionTables = (allTables || []).filter((table) => table.region === region);
  if (!regionTables.length) return false;
  const special = regionTables.flatMap((table) => table.prizes.filter((prize) => /Đặc biệt/i.test(prize.name)).flatMap((prize) => prize.numbers));
  if (!special.length) return false;
  if (station && station !== 'Tất cả') return special.some((number) => number.station === station);
  const regionStations = [...new Set(regionTables.flatMap((table) => table.stations))];
  return regionStations.length ? regionStations.every((name) => special.some((number) => number.station === name)) : true;
}

export default function OrderLotteryCheck({ date, currency = 'VND', historyId = null }) {
  const { config, user } = useAuth();
  const defaultTypes = config.lottery.types;
  const pointAliases = config.lottery.pointAliases || ['d', 'điểm', 'diem'];
  const [types, setTypes] = useState(() => cloneTypes(defaultTypes));
  const [customerName, setCustomerName] = useState(currency === 'JPY' ? 'Tanaka' : 'Anh Nam');
  const [input, setInput] = useState('');
  const [region, setRegion] = useState('Miền Bắc');
  const [station, setStation] = useState('Tất cả');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [dateResultReady, setDateResultReady] = useState(false);
  const [history, setHistory] = useState([]);
  const [savedProfiles, setSavedProfiles] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [readOnlyHistory, setReadOnlyHistory] = useState(false);
  const [historyMsg, setHistoryMsg] = useState(null);
  const [autoSettling, setAutoSettling] = useState(false);
  const [leftView, setLeftView] = useState('input');
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historySyncedAt, setHistorySyncedAt] = useState(null);
  const openedHistoryId = useRef(null);

  const loadHistory = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setHistoryLoading(true);
    try {
      const result = await api(`/calculation-history?_=${Date.now()}`);
      setHistory(result.history || []);
      setHistorySyncedAt(new Date());
    } catch (e) {
      if (!quiet) setHistoryMsg({ type: 'danger', text: e.message });
    } finally {
      if (!quiet) setHistoryLoading(false);
    }
  }, [currency]);
  const loadProfiles = useCallback(async () => {
    try {
      const result = await api(`/customer-profiles?_=${Date.now()}`);
      setSavedProfiles(result.profiles || []);
    } catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  }, []);
  useEffect(() => {
    loadHistory();
    loadProfiles();
    const refresh = () => loadHistory({ quiet: true });
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = window.setInterval(() => { if (leftView === 'history') refresh(); }, 60_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', onVisible); };
  }, [loadHistory, loadProfiles, leftView]);

  useEffect(() => {
    let active = true;
    const loadLottery = (quiet = false) => {
      if (!quiet) { setLoading(true); setError(''); setDateResultReady(false); }
      api(`/lottery?date=${date}&_=${Date.now()}`).then((result) => { if (active) { setData(result); setDateResultReady(result.date === date && !result.isFallback); setError(''); } })
        .catch((e) => { if (active && !quiet) { setData(null); setDateResultReady(false); setError(e.message); } })
        .finally(() => { if (active && !quiet) setLoading(false); });
    };
    loadLottery();
    const timer = window.setInterval(() => {
      if (date === vietnamDate() && isLotteryUpdateWindow()) loadLottery(true);
    }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [date]);

  const tables = useMemo(() => (data?.tables || []).filter((table) => table.region === region), [data, region]);
  const stations = useMemo(() => [...new Set(tables.flatMap((t) => t.stations))], [tables]);
  useEffect(() => { if (station !== 'Tất cả' && !stations.includes(station)) setStation('Tất cả'); }, [stations, station]);
  const drawn = useMemo(() => tables.flatMap((table) => table.prizes.flatMap((prize) => prize.numbers
    .filter((n) => station === 'Tất cả' || n.station === station)
    .map((n) => ({ ...n, region: table.region, prize: prize.name })))), [tables, station]);
  const resultReady = useMemo(() => dateResultReady && hasCompleteResult(data?.tables, region, station), [dateResultReady, data, region, station]);
  const fullInput = useMemo(() => customerName.trim()
    ? `${customerName.trim()}:\n${input.trim()}`.trim()
    : input.trim(), [customerName, input]);
  const parsed = useMemo(() => parseLines(fullInput, types, currency, pointAliases), [fullInput, types, currency, pointAliases]);
  const rows = useMemo(() => parsed.rows.map((row) => row.error ? row : resultReady ? settle(row, drawn, currency) : { ...row, charged: chargedAmount(row, currency), matches: [], wins: 0, payout: 0, pending: true }), [parsed.rows, drawn, resultReady, currency]);
  const stake = rows.reduce((sum, row) => sum + (row.error ? 0 : row.charged), 0);
  const payout = rows.reduce((sum, row) => sum + (row.payout || 0), 0);
  const paid = parsed.paid === null ? stake : Number.isFinite(parsed.paid) ? parsed.paid : 0;
  const debt = stake - paid;
  const profit = paid - payout;
  const saveCalculation = async () => {
    setHistoryMsg(null);
    if (!parsed.customerName) return setHistoryMsg({ type: 'danger', text: 'Vui lòng nhập tên khách ở dòng đầu.' });
    const body = { customerName: parsed.customerName, date, currency, input: fullInput, stake, paid, payout: resultReady ? payout : 0, profit: resultReady ? profit : 0, status: resultReady ? 'settled' : 'pending', region, station, formulaJson: JSON.stringify(types) };
    try {
      const result = await api(`/calculation-history${editingId ? `/${editingId}` : ''}`, { method: editingId ? 'PUT' : 'POST', body });
      if (result.history) {
        const saved = { ...result.history, owner_username: user.username, can_edit: true };
        setHistory((items) => editingId ? items.map((item) => item.id === editingId ? saved : item) : [saved, ...items.filter((item) => item.id !== saved.id)]);
      }
      setHistoryMsg({ type: 'success', text: editingId ? 'Đã cập nhật nội dung tính tiền.' : resultReady ? 'Đã lưu nội dung và kết quả tính tiền.' : 'Đã lưu nội dung tính tiền, đang chờ kết quả đúng ngày.' });
      setEditingId(null); await loadHistory({ quiet: true });
    } catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  };
  const saveProfile = async () => {
    setHistoryMsg(null);
    if (!customerName.trim()) return setHistoryMsg({ type: 'danger', text: 'Vui lòng nhập tên khách hàng.' });
    try {
      const result = await api('/customer-profiles', { method: 'POST', body: { customerName, currency, formulaJson: JSON.stringify(types) } });
      if (result.profile) setSavedProfiles((items) => [result.profile, ...items.filter((item) => item.id !== result.profile.id)]);
      setHistoryMsg({ type: 'success', text: `Đã lưu cấu hình cho ${customerName.trim()}.` });
    } catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  };
  const loadCustomer = (item, edit = false, loadInput = edit) => {
    const extracted = extractCustomer(item.input || '');
    setCustomerName(item.customer_name || extracted.name || '');
    if (loadInput) setInput(extracted.body);
    setTypes(readFormula(item.formula_json, defaultTypes));
    setRegion(REGIONS.includes(item.region) ? item.region : 'Miền Bắc');
    setStation(item.station || 'Tất cả');
    setEditingId(edit ? item.id : null);
    setReadOnlyHistory(loadInput && !edit);
    setLeftView('input');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const editHistory = (item) => loadCustomer(item, true);
  useEffect(() => {
    const requestedId = String(historyId || '');
    if (!requestedId || historyLoading || openedHistoryId.current === requestedId) return;
    const item = history.find((entry) => String(entry.id) === requestedId && entry.currency === currency);
    openedHistoryId.current = requestedId;
    if (!item) {
      setHistoryMsg({ type: 'danger', text: 'Không tìm thấy lịch sử tính tiền này hoặc bạn không có quyền xem.' });
      setLeftView('history');
      return;
    }
    loadCustomer(item, item.can_edit !== false, true);
  }, [historyId, historyLoading, history, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const customerProfiles = useMemo(() => {
    const seen = new Set();
    const profiles = savedProfiles.filter((item) => item.currency === currency).map((item) => ({ ...item, _selectId: `profile:${item.id}` }));
    const legacy = history.filter((item) => item.currency === currency && item.can_edit !== false).map((item) => ({ ...item, _selectId: `history:${item.id}` }));
    return [...profiles, ...legacy].filter((item) => {
      const key = item.customer_name.trim().toLocaleLowerCase('vi');
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }, [savedProfiles, history, currency]);
  const selectedCustomerHistory = useMemo(() => {
    const selectedName = customerName.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
    if (!selectedName) return [];
    return history.filter((item) => item.currency === currency
      && String(item.customer_name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi') === selectedName);
  }, [history, currency, customerName]);
  const updateFormula = (key, field, raw) => {
    const value = String(raw).replace(',', '.');
    if (value && !/^\d*(?:\.\d*)?$/.test(value)) return;
    setTypes((items) => items.map((type) => type.key !== key ? type : ['pointPrice', 'pointPayout'].includes(field)
      ? { ...type, [field]: { ...(type[field] || {}), [currency]: value } }
      : { ...type, [field]: value }));
  };
  const removeHistory = async (item) => {
    if (!window.confirm(`Xóa lịch sử của "${item.customer_name}"?`)) return;
    try { await api(`/calculation-history/${item.id}`, { method: 'DELETE', body: {} }); if (editingId === item.id) setEditingId(null); loadHistory(); }
    catch (e) { setHistoryMsg({ type: 'danger', text: e.message }); }
  };

  useEffect(() => {
    const eligible = history.filter((item) => item.can_edit !== false && item.currency === currency && REGIONS.includes(item.region) && item.calculation_date === date);
    const pending = eligible.filter((item) => item.status === 'pending' && hasCompleteResult(data?.tables, item.region, item.station));
    const incorrectSettled = eligible.filter((item) => item.status === 'settled' && !hasCompleteResult(data?.tables, item.region, item.station));
    if (!dateResultReady || !data || (!pending.length && !incorrectSettled.length) || autoSettling) return;
    let active = true;
    const run = async () => {
      setAutoSettling(true);
      try {
        for (const item of incorrectSettled) {
          await api(`/calculation-history/${item.id}`, { method: 'PUT', body: { customerName: item.customer_name, date: item.calculation_date, currency, input: item.input, stake: item.stake, paid: item.paid, payout: 0, profit: 0, status: 'pending', region: item.region, station: item.station || 'Tất cả', formulaJson: item.formula_json || '' } });
        }
        for (const item of pending) {
          const itemTypes = readFormula(item.formula_json, defaultTypes);
          const itemParsed = parseLines(item.input, itemTypes, currency, pointAliases);
          const itemTables = (data.tables || []).filter((table) => table.region === item.region);
          const itemDrawn = itemTables.flatMap((table) => table.prizes.flatMap((prize) => prize.numbers
            .filter((number) => !item.station || item.station === 'Tất cả' || number.station === item.station)
            .map((number) => ({ ...number, region: table.region, prize: prize.name }))));
          const itemRows = itemParsed.rows.filter((row) => !row.error).map((row) => settle(row, itemDrawn, currency));
          const itemStake = itemRows.reduce((sum, row) => sum + row.charged, 0);
          const itemPayout = itemRows.reduce((sum, row) => sum + row.payout, 0);
          const itemPaid = itemParsed.paid === null ? itemStake : Number.isFinite(itemParsed.paid) ? itemParsed.paid : 0;
          await api(`/calculation-history/${item.id}`, { method: 'PUT', body: { customerName: itemParsed.customerName || item.customer_name, date: item.calculation_date, currency, input: item.input, stake: itemStake, paid: itemPaid, payout: itemPayout, profit: itemPaid - itemPayout, status: 'settled', region: item.region || 'Miền Bắc', station: item.station || 'Tất cả', formulaJson: item.formula_json || '' } });
        }
        if (active) {
          const messages = [];
          if (pending.length) messages.push(`đã tính ${pending.length} khách có kết quả đúng miền`);
          if (incorrectSettled.length) messages.push(`đã trả ${incorrectSettled.length} đơn về trạng thái chờ vì miền chưa có kết quả`);
          setHistoryMsg({ type: 'success', text: messages.join('; ') });
          loadHistory();
        }
      } catch (e) { if (active) setHistoryMsg({ type: 'danger', text: e.message }); }
      finally { if (active) setAutoSettling(false); }
    };
    run();
    return () => { active = false; };
  }, [dateResultReady, data, history, date, currency, defaultTypes]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="row g-3">
    <div className="col-lg-5"><div className="card order-side-card"><div className="card-header order-side-header"><div className="currency-switch" aria-label="Chọn loại tiền"><NavLink className={`currency-switch-option ${currency === 'VND' ? 'active' : ''}`} to={`/don-hang?date=${date}`}>₫ Tiền Việt</NavLink><NavLink className={`currency-switch-option ${currency === 'JPY' ? 'active' : ''}`} to={`/tien-nhat?date=${date}`}>¥ Tiền Nhật</NavLink></div></div><div className="card-body">
      {leftView === 'input' ? <>
      <div className="compact-order-form">
      <div className="customer-picker-row"><label className="form-label mb-0">Tên khách hàng<input className="form-control" value={customerName} readOnly={readOnlyHistory} onChange={(e) => { setCustomerName(e.target.value); setEditingId(null); }} placeholder="Nhập tên khách hàng" /></label><label className="form-label mb-0">Cấu hình đã lưu<select className="form-select" value="" disabled={readOnlyHistory} onChange={(e) => { const item = customerProfiles.find((profile) => profile._selectId === e.target.value); if (item) loadCustomer(item); }}><option value="">Chọn khách để nạp cấu hình</option>{customerProfiles.map((item) => <option key={item._selectId} value={item._selectId}>{item.customer_name}</option>)}</select></label></div>
      <details className="formula-config"><summary>Cấu hình phế và tiền trả mỗi điểm</summary><div className="formula-config-grid"><div className="formula-config-head"><span>Loại</span><span>Phế/điểm</span><span>Trả/điểm</span></div>{types.map((type) => <div className="formula-config-row" key={type.key}><strong>{type.label}</strong><input className="form-control" disabled={readOnlyHistory} inputMode="decimal" aria-label={`Phế ${type.label}`} value={type.pointPrice?.[currency] ?? type.fee ?? 1} onChange={(e) => updateFormula(type.key, 'pointPrice', e.target.value)} /><input className="form-control" disabled={readOnlyHistory} inputMode="decimal" aria-label={`Tiền trả ${type.label}`} value={type.pointPayout?.[currency] ?? type.rate ?? 0} onChange={(e) => updateFormula(type.key, 'pointPayout', e.target.value)} /></div>)}</div><div className="small text-secondary mt-2">Quy ước chung: tiền thu = số điểm × phế/điểm; tiền trúng = số điểm × trả/điểm × số lần trúng. Cấu hình lưu riêng theo khách và loại tiền.</div></details>
      <div className="entry-check-workspace">
        <textarea className="form-control font-monospace order-input" rows="8" value={input} readOnly={readOnlyHistory} onChange={(e) => setInput(e.target.value)} placeholder={currency === 'JPY' ? 'de 04 1man\nlo 24 20d\nx2 04-24 2man\n3.5man' : 'de 04 100k\nlo 24 20d\nx2 04-24 50k\n170k'} />
        <div className="entry-live-check" aria-live="polite">
          <div className={`entry-live-check-title ${parsed.rows.some((row) => row.error) ? 'has-error' : ''}`}>{parsed.rows.length ? parsed.rows.some((row) => row.error) ? 'Cần kiểm tra' : 'Thành công!' : 'Đối chứng nhập liệu'}</div>
          {!parsed.rows.length && <div className="entry-live-empty">Kết quả kiểm tra sẽ hiện ở đây.</div>}
          {parsed.rows.map((row) => <div className={`entry-live-row ${row.error ? 'is-error' : 'is-valid'}`} key={row.index}>
            <div className="entry-live-raw">{row.raw}</div>
            {row.error ? <div>{row.error}</div> : <div><strong>{row.type.label.toLowerCase()}:</strong> {row.numbers.join(' ')} · {format(row.amount)}{isPointType(row.type) ? ' điểm' : currency === 'JPY' ? ' ¥' : ' đ'}</div>}
          </div>)}
        </div>
      </div>
      <div className="small text-secondary mt-1">Đề/Xiên nhập tiền; Lô nhập điểm. Có thể nhập nhiều cặp Lô bằng dấu <code>|</code>, ví dụ <code>lo 24 20d | 56 50d</code>. Dòng cuối có thể là số tiền khách đã thanh toán.</div>
      <div className="small mt-1">Đã thanh toán: <strong>{currency === 'JPY' ? '¥' : ''}{format(paid)}{currency === 'VND' ? ' đ' : ''}</strong>{parsed.paid === null && <span className="text-secondary"> (mặc định bằng tổng tiền đơn)</span>}</div>
      {parsed.paymentError && <div className="small text-danger">{parsed.paymentError}</div>}
      <div className="row g-2 mt-2 check-filter-row"><label className="col-6 form-label">Miền đối chứng<select className="form-select" value={region} disabled={readOnlyHistory} onChange={(e) => setRegion(e.target.value)}>{REGIONS.map((item) => <option key={item}>{item}</option>)}</select></label><label className="col-6 form-label">Đài<select className="form-select" value={station} disabled={readOnlyHistory} onChange={(e) => setStation(e.target.value)}><option value="Tất cả">Tất cả trong miền</option>{stations.map((s) => <option key={s}>{s}</option>)}</select></label></div>
      {loading && <div className="small text-primary mt-2"><span className="spinner-border spinner-border-sm me-1" />Đang lấy kết quả…</div>}
      {error && <div className="alert alert-warning py-2 small mt-2 mb-0">{error}</div>}
      </div>
      </> : <div className="customer-history-panel">
        <div className="d-flex justify-content-between align-items-center gap-2 mb-2"><div><h5 className="mb-0">Lịch sử · {customerName.trim() || 'Chưa chọn khách'}</h5>{historySyncedAt && <div className="small text-secondary">Đồng bộ lúc {historySyncedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>}</div><div className="d-flex align-items-center gap-2">{autoSettling && <span className="small text-primary"><span className="spinner-border spinner-border-sm me-1" />Đang tính…</span>}<button className="btn btn-sm btn-outline-primary" disabled={historyLoading} onClick={() => loadHistory()}>{historyLoading ? 'Đang tải…' : '↻ Đồng bộ'}</button></div></div>
        {historyLoading && !selectedCustomerHistory.length && <div className="text-center text-primary py-4"><span className="spinner-border spinner-border-sm me-2" />Đang tải lịch sử…</div>}
        {!historyLoading && !selectedCustomerHistory.length && <div className="text-center text-secondary py-4">Chưa có lịch sử tính tiền của khách hàng này.</div>}
        <div className="customer-history-list">{selectedCustomerHistory.map((item) => <article className="customer-history-item" key={item.id}>
          <div className="d-flex justify-content-between gap-2"><div><strong>{item.customer_name}</strong><span className={`badge ms-2 ${item.currency === 'JPY' ? 'text-bg-danger' : 'text-bg-primary'}`}>{item.currency === 'JPY' ? '¥ JPY' : '₫ VND'}</span>{item.can_edit === false && <span className="badge text-bg-info ms-2">Tài khoản: {item.owner_username}</span>}<div className="small text-secondary">{new Date(`${item.calculation_date}T00:00:00`).toLocaleDateString('vi-VN')} · {item.region || 'Miền Bắc'}{item.station && item.station !== 'Tất cả' ? ` · ${item.station}` : ''}</div></div>{item.status === 'settled' ? <span className="badge text-bg-success align-self-start">Đã tính</span> : <span className="badge text-bg-warning align-self-start">Chờ kết quả</span>}</div>
          <div className="history-amounts"><span>Tiền đơn <strong>{item.currency === 'JPY' ? '¥' : ''}{format(item.stake)}{item.currency === 'VND' ? ' đ' : ''}</strong></span><span>Đã trả <strong>{item.currency === 'JPY' ? '¥' : ''}{format(item.paid)}{item.currency === 'VND' ? ' đ' : ''}</strong></span><span>Lãi/lỗ <strong className={item.status !== 'settled' ? 'text-secondary' : item.profit >= 0 ? 'text-primary' : 'text-danger'}>{item.status !== 'settled' ? '—' : <>{item.profit >= 0 ? '+' : '-'}{item.currency === 'JPY' ? '¥' : ''}{format(Math.abs(item.profit))}{item.currency === 'VND' ? ' đ' : ''}</>}</strong></span></div>
          {item.can_edit !== false ? item.currency === currency ? <div className="d-flex gap-2 mt-2"><button className="btn btn-sm btn-outline-primary flex-fill" onClick={() => editHistory(item)}>Sửa</button><button className="btn btn-sm btn-outline-danger flex-fill" onClick={() => removeHistory(item)}>Xóa</button></div> : <div className="d-flex gap-2 mt-2"><NavLink className="btn btn-sm btn-outline-primary flex-fill" to={`${item.currency === 'JPY' ? '/tien-nhat' : '/don-hang'}?date=${item.calculation_date}`}>Mở để sửa</NavLink><button className="btn btn-sm btn-outline-danger flex-fill" onClick={() => removeHistory(item)}>Xóa</button></div> : item.currency === currency ? <div className="mt-2"><button className="btn btn-sm btn-outline-primary w-100" onClick={() => loadCustomer(item, false, true)}>Xem nội dung chia sẻ</button></div> : <NavLink className="btn btn-sm btn-outline-primary w-100 mt-2" to={`${item.currency === 'JPY' ? '/tien-nhat' : '/don-hang'}?date=${item.calculation_date}&historyId=${encodeURIComponent(item.id)}`}>Xem nội dung chia sẻ</NavLink>}
        </article>)}</div>
      </div>}
      {readOnlyHistory && leftView === 'input' && <div className="alert alert-info py-2 small mt-2 mb-0">Chỉ xem · nội dung được tài khoản {history.find((item) => String(item.id) === String(historyId))?.owner_username || 'con'} chia sẻ.</div>}
      {leftView === 'input' ? <div className="order-actions"><button className="btn btn-outline-primary" disabled={readOnlyHistory} onClick={saveProfile}>Lưu cấu hình</button><button className="btn btn-outline-secondary" onClick={() => setLeftView('history')}>Lịch sử <span className="badge text-bg-light ms-1">{selectedCustomerHistory.length}</span></button><button className="btn btn-primary" disabled={readOnlyHistory} onClick={saveCalculation}>{editingId ? 'Cập nhật tính tiền' : 'Lưu tính tiền'}</button></div> : <div className="order-actions order-actions-history"><button className="btn btn-primary" onClick={() => setLeftView('input')}>← Nhập dữ liệu</button></div>}
      {historyMsg && <div className={`alert alert-${historyMsg.type} py-2 small mt-2 mb-0`}>{historyMsg.text}</div>}
    </div></div></div>
    <div className="col-lg-7">
      <div className="card mb-3"><div className="card-header d-flex justify-content-between"><strong>Kết quả tính tự động</strong><span className="text-secondary small">{date}</span></div><div className="table-responsive"><table className="table align-middle mb-0 calculation-table"><thead className="table-light"><tr><th>Mục</th><th>Số</th><th className="text-end">Tiền tính phế</th><th>Đối chứng</th><th className="text-end">Tiền trả</th></tr></thead><tbody>
        {!rows.length && <tr><td colSpan="5" className="text-center text-secondary py-4">Nhập dữ liệu để đối chứng.</td></tr>}
        {rows.map((row) => row.error ? <tr className="table-warning" key={row.index}><td colSpan="5"><span className="font-monospace">{row.raw}</span> — {row.error}</td></tr> : <tr className={row.wins ? 'table-success' : ''} key={row.index}>
          <td data-label="Mục"><strong>{row.type.label}</strong><div className="small text-secondary">phế {format(row.type.pointPrice?.[currency] ?? row.type.fee)}/điểm · trả {format(row.type.pointPayout?.[currency] ?? row.type.rate)}/điểm</div></td><td data-label="Số" className="fw-bold fs-5">{row.numbers.join(' – ')}</td><td data-label="Tiền tính phế" className="text-end">{currency === 'JPY' ? '¥' : ''}{format(row.charged)}{currency === 'VND' ? ' đ' : ''}<div className="small text-secondary">{format(row.amount)} điểm</div></td>
          <td data-label="Đối chứng">{row.pending ? <span className="badge text-bg-warning">Chờ đúng ngày</span> : row.wins ? <><span className="badge text-bg-success">Trúng{row.type.mode === 'all' ? ` ${row.wins} lần` : ''}</span><div className="small mt-1">{row.matches.flat().map((hit, i) => <div key={i}>{hit.station} · {hit.prize} · <strong>{hit.value}</strong></div>)}</div></> : <span className="badge text-bg-secondary">Không trúng</span>}</td><td data-label="Tiền trả" className="text-end fw-bold">{row.pending ? '—' : <>{currency === 'JPY' ? '¥' : ''}{format(row.payout)}{currency === 'VND' ? ' đ' : ''}</>}</td>
        </tr>)}</tbody></table></div></div>
      <div className="card"><div className="card-body settlement-summary">
        <div><span>Tổng tiền đơn</span><strong>{currency === 'JPY' ? '¥' : ''}{format(stake)}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>Khách đã thanh toán</span><strong>{currency === 'JPY' ? '¥' : ''}{format(paid)}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>{debt > 0 ? 'Khách còn thiếu' : debt < 0 ? 'Khách trả thừa' : 'Công nợ'}</span><strong className={debt > 0 ? 'text-danger' : 'text-primary'}>{currency === 'JPY' ? '¥' : ''}{format(Math.abs(debt))}{currency === 'VND' ? ' đ' : ''}</strong></div>
        <div><span>Tiền phải trả khi trúng</span><strong className="text-success">{resultReady ? <>{currency === 'JPY' ? '¥' : ''}{format(payout)}{currency === 'VND' ? ' đ' : ''}</> : 'Chờ kết quả đúng ngày'}</strong></div>
        <div className="pt-2 border-top"><span className="fw-semibold">{resultReady ? (profit >= 0 ? 'Lãi' : 'Lỗ') : 'Lãi / lỗ'}</span><strong className={resultReady ? (profit >= 0 ? 'text-primary' : 'text-danger') : 'text-secondary'}>{resultReady ? <>{currency === 'JPY' ? '¥' : ''}{format(Math.abs(profit))}{currency === 'VND' ? ' đ' : ''}</> : '—'}</strong></div>
      </div></div>
      {editingId && <button className="btn btn-sm btn-outline-secondary mt-2" onClick={() => setEditingId(null)}>Hủy sửa lịch sử</button>}
      {data && <div className="small text-secondary mt-2">Đối chứng từ <a href={data.sourceUrl} target="_blank" rel="noreferrer">KQXS.vn</a>.</div>}
    </div>
  </div>;
}
