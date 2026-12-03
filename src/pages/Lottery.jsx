import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

const money = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n || 0));

function HeadTail({ numbers }) {
  const groups = Array.from({ length: 10 }, () => []);
  numbers.forEach((item) => {
    const last = item.value.slice(-2);
    if (/^\d{2}$/.test(last)) groups[Number(last[0])].push({ tail: last[1], special: /Đặc biệt/i.test(item.prize) });
  });
  return <table className="head-tail-table"><thead><tr><th>Đầu</th><th>Đít</th></tr></thead><tbody>{groups.map((list, head) => <tr key={head}><th>{head}</th><td>{list.length ? list.map((item, i) => <span className={item.special ? 'special-tail' : ''} key={i}>{item.tail}{i < list.length - 1 ? ',' : ''}</span>) : '—'}</td></tr>)}</tbody></table>;
}

function parseChecks(input, defaultRate) {
  return input.split(/\n/).map((line, index) => {
    const parts = line.trim().split(/[\s,;|]+/).filter(Boolean);
    if (!parts.length) return null;
    const number = (parts[0].match(/\d+/)?.[0] || '').slice(-3);
    const amount = Number(String(parts[1] || '').replace(/[^\d]/g, ''));
    const rate = Number(String(parts[2] || defaultRate).replace(',', '.'));
    if (!/^\d{2,3}$/.test(number) || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(rate) || rate < 0) {
      return { index, raw: line, error: 'Dòng chưa đúng định dạng' };
    }
    return { index, raw: line, number, amount, rate };
  }).filter(Boolean);
}

export default function Lottery() {
  const [date, setDate] = useState(today);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [region, setRegion] = useState('Tất cả');
  const [station, setStation] = useState('Tất cả');
  const [digits, setDigits] = useState('full');
  const [tail, setTail] = useState('');
  const [entry, setEntry] = useState('04 100000 70\n24 50000 70');
  const [defaultRate, setDefaultRate] = useState('70');
  const [now, setNow] = useState(() => new Date());

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try { setData(await api(`/lottery?date=${date}&fallback=1`)); }
    catch (e) { if (!silent) setData(null); setError(e.message); }
    finally { if (!silent) setLoading(false); }
  };
  useEffect(() => { load(); }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = setInterval(() => {
      const current = new Date();
      setNow(current);
      if (date === today() && current.getHours() >= 18 && current.getHours() < 20) load(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = date === today() && now.getHours() >= 18 && now.getHours() < 20;

  const tables = useMemo(() => (data?.tables || []).filter((t) => region === 'Tất cả' || t.region === region), [data, region]);
  const stations = useMemo(() => [...new Set(tables.flatMap((t) => t.stations))], [tables]);
  const drawn = useMemo(() => tables.flatMap((table) => table.prizes.flatMap((prize) => prize.numbers
    .filter((n) => station === 'Tất cả' || n.station === station)
    .map((n) => ({ ...n, region: table.region, prize: prize.name })))), [tables, station]);
  const checks = useMemo(() => parseChecks(entry, defaultRate).map((row) => {
    if (row.error) return row;
    const hits = drawn.filter((n) => n.value.endsWith(row.number));
    return { ...row, hits, payout: row.amount * row.rate * hits.length };
  }), [entry, defaultRate, drawn]);
  const totalStake = checks.reduce((s, r) => s + (r.error ? 0 : r.amount), 0);
  const totalPayout = checks.reduce((s, r) => s + (r.payout || 0), 0);

  useEffect(() => { if (station !== 'Tất cả' && !stations.includes(station)) setStation('Tất cả'); }, [stations, station]);

  return <div className="lottery-page">
    <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-3">
      <div><div className="d-flex align-items-center gap-2"><h1 className="h3 mb-1">Kết quả trực tiếp</h1>{live && <span className="badge rounded-pill text-bg-danger live-badge">● Đang cập nhật</span>}</div><p className="text-secondary mb-0">Tự động cập nhật mỗi 30 giây trong khung 18:00–20:00.</p></div>
      <div className="d-flex gap-2"><input className="form-control" type="date" value={date} onChange={(e) => setDate(e.target.value)} /><button className="btn btn-primary text-nowrap" onClick={load} disabled={loading}>{loading ? 'Đang tải…' : 'Làm mới'}</button></div>
    </div>
    {data?.isFallback && <div className="alert alert-info py-2">Ngày {new Date(`${data.requestedDate}T00:00:00`).toLocaleDateString('vi-VN')} chưa có kết quả. Đang hiển thị kết quả gần nhất của ngày <strong>{new Date(`${data.date}T00:00:00`).toLocaleDateString('vi-VN')}</strong>. Trang vẫn tự kiểm tra để cập nhật kết quả mới.</div>}
    {error && <div className="alert alert-warning">{error}</div>}
    <div className="row g-3">
      <div className="col-xl-7">
        <section className="card shadow-sm border-0">
          <div className="card-body border-bottom d-flex flex-wrap gap-2 align-items-end">
            <label className="form-label mb-0 flex-grow-1">Miền<select className="form-select mt-1" value={region} onChange={(e) => setRegion(e.target.value)}><option>Tất cả</option><option>Miền Bắc</option><option>Miền Trung</option><option>Miền Nam</option></select></label>
            <label className="form-label mb-0 flex-grow-1">Đài<select className="form-select mt-1" value={station} onChange={(e) => setStation(e.target.value)}><option>Tất cả</option>{stations.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label className="form-label mb-0">Hiển thị<select className="form-select mt-1" value={digits} onChange={(e) => setDigits(e.target.value)}><option value="full">Đầy đủ</option><option value="2">2 số cuối</option><option value="3">3 số cuối</option></select></label>
            <label className="form-label mb-0">Lọc đuôi<input className="form-control mt-1" inputMode="numeric" maxLength="3" placeholder="VD: 04" value={tail} onChange={(e) => setTail(e.target.value.replace(/\D/g, ''))} /></label>
          </div>
          <div className="card-body result-scroll">
            {!data && !loading && <div className="text-secondary text-center py-5">Chọn ngày để xem kết quả.</div>}
            {tables.map((table) => {
              const tableNumbers = table.prizes.flatMap((prize) => prize.numbers.filter((n) => station === 'Tất cả' || n.station === station).map((n) => ({ ...n, prize: prize.name })));
              return <div className="result-block" key={table.id}>
              <div className="result-title"><span>{table.region}</span><small>{table.title.replace(/^Xổ số\s*/i, '')}</small></div>
              <div className="live-result-layout"><div className="table-responsive"><table className="table result-table mb-0"><tbody>{table.prizes.map((prize) => {
                const nums = prize.numbers.filter((n) => (station === 'Tất cả' || n.station === station) && (!tail || n.value.endsWith(tail)));
                return <tr className={/Đặc biệt/i.test(prize.name) ? 'special-prize-row' : ''} key={prize.name}><th>{prize.name.replace('Giải ', '').replace('Đặc biệt', 'ĐB')}</th><td><div className="result-number-grid">{nums.length ? nums.map((n, i) => <span className="result-number" title={n.station} key={`${n.value}-${i}`}>{digits === 'full' ? n.value : n.value.slice(-Number(digits))}</span>) : <span className="text-secondary">—</span>}</div></td></tr>;
              })}</tbody></table></div><HeadTail numbers={tableNumbers} /></div>
            </div>})}
          </div>
          {data && <div className="card-footer bg-white small text-secondary">Nguồn: <a href={data.sourceUrl} target="_blank" rel="noreferrer">KQXS.vn</a> · Cập nhật {new Date(data.fetchedAt).toLocaleTimeString('vi-VN')}</div>}
        </section>
      </div>
      <div className="col-xl-5">
        <section className="card shadow-sm border-0 sticky-xl-top" style={{ top: '1rem' }}>
          <div className="card-body">
            <h2 className="h5">Nhập số để đối chứng</h2>
            <p className="small text-secondary">Mỗi dòng: <strong>số · tiền · tỉ lệ</strong>. Nếu bỏ tỉ lệ, hệ thống dùng tỉ lệ mặc định.</p>
            <textarea className="form-control font-monospace" rows="7" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder={'04 100000 70\n123 50000 600'} />
            <label className="form-label mt-3">Tỉ lệ mặc định<input type="number" min="0" step="0.1" className="form-control" value={defaultRate} onChange={(e) => setDefaultRate(e.target.value)} /></label>
          </div>
          <div className="table-responsive"><table className="table table-sm align-middle mb-0 check-table"><thead><tr><th>Số</th><th>Tiền</th><th>Trúng</th><th className="text-end">Kết quả</th></tr></thead><tbody>{checks.map((row) => row.error ? <tr className="table-warning" key={row.index}><td colSpan="4"><span className="font-monospace">{row.raw}</span> — {row.error}</td></tr> : <tr className={row.hits.length ? 'table-success' : ''} key={row.index}><td className="fw-bold">{row.number}</td><td>{money(row.amount)}</td><td>{row.hits.length ? <span title={row.hits.map((h) => `${h.station} ${h.prize}: ${h.value}`).join('\n')}>{row.hits.length} lần</span> : 'Không'}</td><td className="text-end fw-semibold">{money(row.payout)} đ</td></tr>)}</tbody></table></div>
          <div className="card-body settlement-summary"><div><span>Tổng tiền nhập</span><strong>{money(totalStake)} đ</strong></div><div><span>Tổng trả theo tỉ lệ</span><strong className="text-success">{money(totalPayout)} đ</strong></div><div><span>Chênh lệch</span><strong className={totalStake - totalPayout >= 0 ? 'text-primary' : 'text-danger'}>{money(totalStake - totalPayout)} đ</strong></div></div>
        </section>
      </div>
    </div>
  </div>;
}
