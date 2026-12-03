import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { CURRENCIES, today } from '../format.js';
import { MoneyLines, sumBy } from '../components/Money.jsx';

// Gom các dòng (mỗi dòng 1 loại tiền) theo key -> { key, label, thu:{VND,JPY}, chi:{...}, count }
function group(rows, keyOf, labelOf) {
  const m = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const g = m.get(k) || { key: k, label: labelOf(r), id: r.id, thu: {}, chi: {}, count: 0 };
    g.thu[r.currency] = r.thu;
    g.chi[r.currency] = r.chi;
    g.count += r.count;
    m.set(k, g);
  }
  return [...m.values()];
}
const diff = (a, b) => Object.fromEntries(CURRENCIES.map((c) => [c, (a[c] || 0) - (b[c] || 0)]));

function toCsv(rows) {
  const lines = [['Khách hàng', 'Loại tiền', 'Số giao dịch', 'Thu', 'Chi', 'Chênh lệch']];
  for (const r of rows) lines.push([r.name, r.currency, r.count, r.thu, r.chi, r.thu - r.chi]);
  return '﻿' + lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

export default function Report() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') || today().slice(0, 8) + '01';
  const to = params.get('to') || today();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      setData(await api(`/report?from=${from}&to=${to}`));
    } catch (e) { setError(e.message); }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const customers = useMemo(() => (data ? group(data.byCustomer, (r) => r.id, (r) => r.name) : []), [data]);
  const days = useMemo(() => (data ? group(data.byDay, (r) => r.date, (r) => r.date) : []), [data]);
  const totalThu = data ? sumBy(data.byDay, 'thu') : {};
  const totalChi = data ? sumBy(data.byDay, 'chi') : {};

  const exportCsv = () => {
    const blob = new Blob([toCsv(data.byCustomer)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bao-cao_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <h4 className="mb-0">Báo cáo thu chi</h4>
        <div className="d-flex gap-2 no-print">
          <button className="btn btn-sm btn-outline-secondary" onClick={() => window.print()}>In</button>
          <button className="btn btn-sm btn-outline-primary" onClick={exportCsv} disabled={!data?.byCustomer.length}>Xuất CSV</button>
        </div>
      </div>

      <div className="d-flex align-items-center gap-2 flex-wrap mb-3 no-print">
        <label className="small">Từ</label>
        <input type="date" className="form-control form-control-sm" style={{ width: 150 }} value={from}
          onChange={(e) => e.target.value && setParams({ from: e.target.value, to })} />
        <label className="small">đến</label>
        <input type="date" className="form-control form-control-sm" style={{ width: 150 }} value={to}
          onChange={(e) => e.target.value && setParams({ from, to: e.target.value })} />
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}
      {!data ? null : (
        <>
          <div className="row g-3 mb-3">
            {[
              ['Tổng thu', totalThu, 'amount-thu'],
              ['Tổng chi', totalChi, 'amount-chi'],
              ['Chênh lệch', diff(totalThu, totalChi), ''],
            ].map(([label, values, cls]) => (
              <div className="col-sm-4" key={label}>
                <div className="card"><div className="card-body py-2">
                  <div className="small text-muted">{label}</div>
                  <div className="fs-5 fw-semibold"><MoneyLines values={values} className={cls} showZero convert /></div>
                </div></div>
              </div>
            ))}
          </div>

          <div className="row g-3">
            <div className="col-lg-7">
              <div className="card">
                <div className="card-header fw-semibold">Theo khách hàng</div>
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead className="table-light"><tr><th>Khách hàng</th><th className="text-end">Thu</th><th className="text-end">Chi</th><th className="text-end">Chênh lệch</th></tr></thead>
                    <tbody>
                      {customers.length === 0 && <tr><td colSpan={4} className="text-muted">Không có giao dịch trong khoảng này.</td></tr>}
                      {customers.map((r) => (
                        <tr key={r.key}>
                          <td><Link to={`/customers/${r.id}/${to}`}>{r.label}</Link> <span className="text-muted small">({r.count})</span></td>
                          <td className="text-end"><MoneyLines values={r.thu} className="amount-thu" /></td>
                          <td className="text-end"><MoneyLines values={r.chi} className="amount-chi" /></td>
                          <td className="text-end fw-semibold"><MoneyLines values={diff(r.thu, r.chi)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className="col-lg-5">
              <div className="card">
                <div className="card-header fw-semibold">Theo ngày</div>
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead className="table-light"><tr><th>Ngày</th><th className="text-end">Thu</th><th className="text-end">Chi</th></tr></thead>
                    <tbody>
                      {days.length === 0 && <tr><td colSpan={3} className="text-muted">–</td></tr>}
                      {days.map((r) => (
                        <tr key={r.key}>
                          <td><Link to={`/?date=${r.key}`}>{r.key.split('-').reverse().join('/')}</Link></td>
                          <td className="text-end"><MoneyLines values={r.thu} className="amount-thu" /></td>
                          <td className="text-end"><MoneyLines values={r.chi} className="amount-chi" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
