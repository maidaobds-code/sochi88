import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { ALLOWED_MULTIPLIERS, CURRENCIES, DEFAULT_CONFIG, KEYWORD_PRESETS, applyFormula, validateConfig } from '../shared/config.js';
import { createParser } from '../parseMessages.js';
import { money, pctLabel } from '../format.js';
import PasswordInput from '../components/PasswordInput.jsx';

const nf = new Intl.NumberFormat('vi-VN');
const toText = (arr) => arr.join(', ');
const toList = (text) => text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);

function UserAccounts() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: '', password: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api('/users').then((result) => setUsers(result.users)).catch((e) => setMsg({ type: 'danger', text: e.message }));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const create = async (event) => {
    event.preventDefault(); setMsg(null); setBusy(true);
    try {
      await api('/users', { method: 'POST', body: form });
      setForm({ username: '', password: '' });
      setMsg({ type: 'success', text: 'Đã tạo tài khoản người dùng.' });
      load();
    } catch (e) { setMsg({ type: 'danger', text: e.message }); }
    finally { setBusy(false); }
  };
  const remove = async (user) => {
    if (!window.confirm(`Xóa tài khoản "${user.username}"? Dữ liệu thuộc tài khoản này cũng sẽ bị xóa.`)) return;
    try { await api(`/users/${user.id}`, { method: 'DELETE', body: {} }); load(); }
    catch (e) { setMsg({ type: 'danger', text: e.message }); }
  };
  const updateAccess = async (user, patch) => {
    setMsg(null);
    try {
      await api(`/users/${user.id}/access`, { method: 'PUT', body: { role: patch.role ?? user.role, parentUserId: patch.parentUserId !== undefined ? patch.parentUserId : user.parent_user_id } });
      setMsg({ type: 'success', text: `Đã cập nhật phân cấp cho ${user.username}.` });
      load();
    } catch (e) { setMsg({ type: 'danger', text: e.message }); load(); }
  };
  return <div className="row g-3">
    <div className="col-lg-5"><div className="card"><div className="card-header fw-semibold">Thêm tài khoản</div><div className="card-body">
      <form onSubmit={create}>
        <label className="form-label">Tên đăng nhập<input className="form-control" autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required minLength="3" /></label>
        <label className="form-label w-100">Mật khẩu ban đầu<PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength="8" /></label>
        <div className="form-text mb-3">Tài khoản mới là người dùng thường, không được truy cập trang Quản trị.</div>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo tài khoản'}</button>
      </form>
      {msg && <div className={`alert alert-${msg.type} py-2 mt-3 mb-0`}>{msg.text}</div>}
    </div></div></div>
    <div className="col-lg-7"><div className="card"><div className="card-header fw-semibold">Danh sách và phân cấp tài khoản</div><div className="table-responsive"><table className="table align-middle mb-0"><thead className="table-light"><tr><th>Tên đăng nhập</th><th>Quyền</th><th>Tài khoản cha</th><th>Xác thực 2 lớp</th><th /></tr></thead><tbody>
      {users.map((user) => <tr key={user.id}><td className="fw-semibold">{user.username}{String(user.id) === String(currentUser.id) && <div className="small text-primary">Đang đăng nhập</div>}</td><td><select className="form-select form-select-sm" value={user.role} disabled={String(user.id) === String(currentUser.id)} onChange={(e) => updateAccess(user, { role: e.target.value })}><option value="user">Người dùng</option><option value="admin">Quản trị</option></select></td><td><select className="form-select form-select-sm" value={user.parent_user_id || ''} onChange={(e) => updateAccess(user, { parentUserId: e.target.value || null })}><option value="">Không có (cấp cao nhất)</option>{users.filter((parent) => String(parent.id) !== String(user.id)).map((parent) => <option key={parent.id} value={parent.id}>{parent.username} · {parent.role === 'admin' ? 'Quản trị' : 'Người dùng'}</option>)}</select></td><td>{user.totpEnabled ? 'Đã bật' : 'Chưa bật'}</td><td className="text-end">{user.role !== 'admin' && <button className="btn btn-sm btn-outline-danger" onClick={() => remove(user)}>Xóa</button>}</td></tr>)}
    </tbody></table></div></div></div>
  </div>;
}

function LotteryFormulaEditor() {
  const { config, setConfig } = useAuth();
  const [types, setTypes] = useState(() => JSON.parse(JSON.stringify(config.lottery.types)));
  const [pointAliases, setPointAliases] = useState(() => config.lottery.pointAliases || ['d', 'điểm', 'diem']);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setTypes(JSON.parse(JSON.stringify(config.lottery.types))); setPointAliases(config.lottery.pointAliases || ['d', 'điểm', 'diem']); }, [config.lottery]);
  const update = (i, patch) => setTypes(types.map((type, j) => j === i ? { ...type, ...patch } : type));
  const addType = () => {
    let n = types.length + 1;
    while (types.some((type) => type.key === `loai${n}`)) n += 1;
    setTypes([...types, { key: `loai${n}`, label: `Loại mới ${n}`, aliases: [`lm${n}`], mode: 'all', count: 1, fee: 1, rate: 1 }]);
  };
  const addAlias = (i) => {
    const value = window.prompt('Nhập viết tắt mới (không có khoảng trắng):');
    if (!value?.trim()) return;
    update(i, { aliases: [...new Set([...types[i].aliases, value.trim().toLowerCase()])] });
  };
  const removeType = (i) => {
    if (types.length <= 1) return setMsg({ type: 'danger', text: 'Phải giữ lại ít nhất một loại.' });
    if (window.confirm(`Xóa loại "${types[i].label}"?`)) setTypes(types.filter((_, j) => j !== i));
  };
  const save = async () => {
    setMsg(null);
    try {
      const { config: saved } = await api('/config/lottery', { method: 'PUT', body: { types, pointAliases } });
      setConfig(saved); setMsg({ type: 'success', text: 'Đã lưu viết tắt và công thức Đề, Lô, Lô xiên.' });
    } catch (e) { setMsg({ type: 'danger', text: e.message }); }
  };
  return <div className="lottery-formula-editor">
    <div className="formula-editor-header"><div><h5 className="mb-1">Công thức Đề · Lô · Lô xiên</h5><div className="small text-secondary">Đề và Xiên tính theo tiền nhập × hệ số. Riêng Lô tính theo số điểm × số tiền mỗi điểm; tiền trúng nhân thêm số lần xuất hiện.</div></div><div className="formula-editor-actions"><button className="btn btn-outline-primary" onClick={addType}>+ Thêm loại mới</button><button className="btn btn-primary" onClick={save}>Lưu công thức</button></div></div>
    {msg && <div className={`alert alert-${msg.type} py-2`}>{msg.text}</div>}
    <div className="card mb-3 shadow-none"><div className="card-body py-3"><label className="form-label fw-semibold">Viết tắt của điểm Lô</label><input className="form-control" value={pointAliases.join(', ')} onChange={(e) => setPointAliases(toList(e.target.value))} placeholder="d, điểm, diem" /><div className="form-text">Ví dụ: <code>lo 24 20d</code> được hiểu là số 24 đánh 20 điểm. Ký hiệu <code>d</code> không còn là đơn vị tiền.</div></div></div>
    <div className="table-responsive formula-table-wrap"><table className="table align-middle bg-white border formula-table"><thead className="table-light"><tr><th>Tên mục</th><th>Viết tắt</th><th>Cách đối chứng</th><th>Số lượng</th><th>Phế / tiền thu</th><th>Tỉ lệ / tiền trả</th><th /></tr></thead><tbody>
      {types.map((type, i) => <tr key={type.key}>
        <td data-label="Tên mục"><input className="form-control" value={type.label} onChange={(e) => update(i, { label: e.target.value })} /></td>
        <td data-label="Viết tắt"><input className="form-control" value={type.aliases.join(', ')} onChange={(e) => update(i, { aliases: toList(e.target.value) })} /><div className="d-flex justify-content-between align-items-center gap-2"><div className="form-text">Cách nhau bằng dấu phẩy</div><button type="button" className="btn btn-sm btn-link px-0 text-nowrap" onClick={() => addAlias(i)}>+ Viết tắt</button></div></td>
        <td data-label="Cách đối chứng"><select className="form-select mb-1" value={type.mode} onChange={(e) => update(i, { mode: e.target.value })}><option value="special">2 số cuối giải đặc biệt</option><option value="first">2 số cuối giải nhất</option><option value="all">2 số cuối tất cả giải</option><option value="combo">Tất cả số cùng xuất hiện</option></select><select className="form-select" value={type.calculation || 'multiplier'} onChange={(e) => update(i, { calculation: e.target.value })}><option value="multiplier">Tính theo tiền × hệ số</option><option value="points">Tính theo điểm</option></select></td>
        <td data-label="Số lượng"><input className="form-control" type="number" min="1" max="10" value={type.count} disabled={type.mode !== 'combo'} onChange={(e) => update(i, { count: Number(e.target.value) })} /></td>
        <td data-label="Phế / tiền thu">{type.calculation === 'points' ? <><div className="input-group mb-1"><span className="input-group-text">VND</span><input className="form-control" type="number" min="0" step="1" value={type.pointPrice?.VND ?? 0} onChange={(e) => update(i, { pointPrice: { ...type.pointPrice, VND: e.target.value } })} /></div><div className="input-group"><span className="input-group-text">JPY</span><input className="form-control" type="number" min="0" step="1" value={type.pointPrice?.JPY ?? 0} onChange={(e) => update(i, { pointPrice: { ...type.pointPrice, JPY: e.target.value } })} /></div></> : <div className="input-group"><span className="input-group-text">×</span><input className="form-control" type="number" min="0" step="0.01" value={type.fee ?? 1} onChange={(e) => update(i, { fee: e.target.value })} /></div>}</td>
        <td data-label="Tỉ lệ / tiền trả">{type.calculation === 'points' ? <><div className="input-group mb-1"><span className="input-group-text">VND</span><input className="form-control" type="number" min="0" step="1" value={type.pointPayout?.VND ?? 0} onChange={(e) => update(i, { pointPayout: { ...type.pointPayout, VND: e.target.value } })} /></div><div className="input-group"><span className="input-group-text">JPY</span><input className="form-control" type="number" min="0" step="1" value={type.pointPayout?.JPY ?? 0} onChange={(e) => update(i, { pointPayout: { ...type.pointPayout, JPY: e.target.value } })} /></div></> : <div className="input-group"><span className="input-group-text">×</span><input className="form-control" type="number" min="0" step="0.01" value={type.rate} onChange={(e) => update(i, { rate: e.target.value })} /></div>}</td>
        <td className="formula-delete-cell"><button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeType(i)}>Xóa loại</button></td>
      </tr>)}
    </tbody></table></div>
    <div className="alert alert-info small">Kiểu tiền: <code>de 04 100k</code>. Kiểu điểm: <code>lo 24 20d, 34 50d</code>. Với Lô, nhập trực tiếp số tiền mỗi điểm riêng cho VND và JPY, ví dụ phế 21.000 và trả 80.000.</div>
  </div>;
}

// Ô nhập danh sách từ, cách nhau bằng dấu phẩy
function WordList({ label, value, onChange, help }) {
  const [text, setText] = useState(toText(value));
  return (
    <div className="mb-3">
      <label className="form-label fw-semibold">{label}</label>
      <input className="form-control" value={text}
        onChange={(e) => { setText(e.target.value); onChange(toList(e.target.value)); }} />
      {help && <div className="form-text">{help}</div>}
    </div>
  );
}

function UnitTable({ currency, units, onChange }) {
  const update = (i, patch) => onChange(units.map((u, j) => (j === i ? { ...u, ...patch } : u)));
  return (
    <table className="table table-sm align-middle mb-2">
      <thead><tr><th>Chữ viết tắt</th><th>Nhân với</th><th /></tr></thead>
      <tbody>
        {units.map((u, i) => (
          <tr key={i}>
            <td><input className="form-control form-control-sm" value={u.word} onChange={(e) => update(i, { word: e.target.value })} /></td>
            <td>
              <select className="form-select form-select-sm" value={u.mult} onChange={(e) => update(i, { mult: Number(e.target.value) })}>
                {ALLOWED_MULTIPLIERS.map((m) => <option key={m} value={m}>× {nf.format(m)}</option>)}
              </select>
            </td>
            <td className="text-end"><button className="btn btn-sm btn-outline-danger" onClick={() => onChange(units.filter((_, j) => j !== i))}>Xóa</button></td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={3}>
        <button className="btn btn-sm btn-outline-secondary" onClick={() => onChange([...units, { word: '', mult: 1 }])}>+ Thêm đơn vị {currency === 'JPY' ? 'tiền Nhật' : 'tiền Việt'}</button>
      </td></tr></tfoot>
    </table>
  );
}

function ConfigEditor() {
  const { config, setConfig } = useAuth();
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(config)));
  const [version, setVersion] = useState(0); // đổi key để làm mới các ô nhập sau khi nạp mẫu
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState('Anh Nam thu 1,5tr tiền hàng\nTanaka 入金 5000円\nJohn pay 200k taxi\nHùng 3 thùng x 120k');

  // Nạp lại bản nháp khi cấu hình trên server thay đổi (tải lần đầu hoặc sau khi lưu)
  const [loadedFrom, setLoadedFrom] = useState(() => JSON.stringify(config));
  useEffect(() => {
    const json = JSON.stringify(config);
    if (json !== loadedFrom) {
      setLoadedFrom(json);
      setDraft(JSON.parse(json));
      setVersion((v) => v + 1);
    }
  }, [config, loadedFrom]);

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setFormula = (patch) => setDraft((d) => ({ ...d, formula: { ...d.formula, ...patch } }));

  // Kiểm tra ngay trên trình duyệt, đồng thời chạy thử bộ đọc với cấu hình đang sửa
  const { checked, error } = useMemo(() => {
    try { return { checked: validateConfig(draft), error: '' }; }
    catch (e) { return { checked: null, error: e.message }; }
  }, [draft]);
  const preview = useMemo(() => (checked ? createParser(checked).parseMessages(sample) : []), [checked, sample]);

  const addPreset = (key) => {
    const p = KEYWORD_PRESETS[key];
    const merge = (a, b) => [...new Set([...a, ...b])];
    set({ keywords: { thu: merge(draft.keywords.thu, p.thu), chi: merge(draft.keywords.chi, p.chi) } });
    setVersion((v) => v + 1);
  };
  const usePresetOnly = (key) => {
    const p = KEYWORD_PRESETS[key];
    set({ keywords: { thu: [...p.thu], chi: [...p.chi] } });
    setVersion((v) => v + 1);
  };
  const resetAll = () => {
    if (!window.confirm('Khôi phục toàn bộ cấu hình về mặc định?')) return;
    setDraft(JSON.parse(JSON.stringify(DEFAULT_CONFIG)));
    setVersion((v) => v + 1);
  };

  const save = async () => {
    setMsg(null);
    if (error) return setMsg({ type: 'danger', text: error });
    setBusy(true);
    try {
      const { config: saved } = await api('/config', { method: 'PUT', body: { config: draft } });
      setConfig(saved);
      setDraft(JSON.parse(JSON.stringify(saved)));
      setVersion((v) => v + 1);
      setMsg({ type: 'success', text: 'Đã lưu cấu hình. Áp dụng cho các giao dịch nhập từ bây giờ (giao dịch cũ giữ nguyên).' });
    } catch (e) { setMsg({ type: 'danger', text: e.message }); }
    finally { setBusy(false); }
  };

  const f = draft.formula;
  const exampleAmount = 1_000_000;
  const ex = (type) => checked ? applyFormula(exampleAmount, type, 'VND', null, checked) : null;

  return (
    <>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <h5 className="mb-0">Từ khóa, đơn vị tiền, công thức</h5>
        <div className="d-flex gap-2">
          <button className="btn btn-sm btn-outline-secondary" onClick={resetAll}>Khôi phục mặc định</button>
          <button className="btn btn-sm btn-primary" onClick={save} disabled={busy || !!error}>Lưu cấu hình</button>
        </div>
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {msg && <div className={`alert alert-${msg.type} py-2`}>{msg.text}</div>}

      <div className="row g-3">
        <div className="col-lg-6">
          <div className="card mb-3">
            <div className="card-header fw-semibold">Công thức tính tiền</div>
            <div className="card-body">
              <p className="small text-muted">Thực tế = Số tiền × (1 + % / 100), rồi làm tròn. Ví dụ −5 là chiết khấu 5%, 2 là cộng thêm 2%. Khách có % riêng (sửa ở thông tin khách) sẽ dùng % riêng.</p>
              <div className="row g-2 mb-3">
                {[['thu', 'thuPercent', 'Khi thu'], ['chi', 'chiPercent', 'Khi chi']].map(([type, key, label]) => (
                  <div className="col-6" key={key}>
                    <label className="form-label fw-semibold">{label} (%)</label>
                    <input className="form-control" inputMode="decimal" value={f[key]}
                      onChange={(e) => setFormula({ [key]: e.target.value.replace(',', '.') })} />
                    {ex(type) && (
                      <div className="form-text">{money(exampleAmount)} → <b>{money(ex(type).amount)}</b>{ex(type).percent ? ` (${pctLabel(ex(type).percent)})` : ''}</div>
                    )}
                  </div>
                ))}
              </div>
              <div className="row g-2">
                {CURRENCIES.map((c) => (
                  <div className="col-6" key={c}>
                    <label className="form-label fw-semibold">Làm tròn {c === 'VND' ? 'tiền Việt' : 'tiền Nhật'}</label>
                    <select className="form-select" value={f.rounding[c]}
                      onChange={(e) => setFormula({ rounding: { ...f.rounding, [c]: Number(e.target.value) } })}>
                      {ALLOWED_MULTIPLIERS.filter((m) => m <= 100_000).map((m) => (
                        <option key={m} value={m}>{m === 1 ? 'Không làm tròn' : `Đến ${money(m, c)}`}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-header fw-semibold">Từ khóa thu / chi</div>
            <div className="card-body" key={`kw-${version}`}>
              <div className="mb-3 d-flex flex-wrap gap-2 align-items-center">
                <span className="small text-muted">Bộ ngôn ngữ:</span>
                {Object.entries(KEYWORD_PRESETS).map(([key, p]) => (
                  <div className="btn-group btn-group-sm" key={key}>
                    <button className="btn btn-outline-primary" onClick={() => usePresetOnly(key)} title="Chỉ dùng ngôn ngữ này">{p.label}</button>
                    <button className="btn btn-outline-primary" onClick={() => addPreset(key)} title="Thêm vào danh sách hiện có">+</button>
                  </div>
                ))}
              </div>
              <WordList label="Từ khóa THU (khách trả tiền cho bạn)" value={draft.keywords.thu}
                onChange={(thu) => set({ keywords: { ...draft.keywords, thu } })} help="Cách nhau bằng dấu phẩy. Không phân biệt hoa thường." />
              <WordList label="Từ khóa CHI (bạn trả tiền cho khách)" value={draft.keywords.chi}
                onChange={(chi) => set({ keywords: { ...draft.keywords, chi } })} />
              <WordList label="Dấu nhân (số lượng × đơn giá)" value={draft.qtySeparators}
                onChange={(qtySeparators) => set({ qtySeparators })} />
              <label className="form-label fw-semibold">Khi tin nhắn không ghi thu/chi</label>
              <select className="form-select" value={draft.defaultType} onChange={(e) => set({ defaultType: e.target.value })}>
                <option value="thu">Mặc định là thu</option>
                <option value="chi">Mặc định là chi</option>
                <option value="">Báo lỗi, bắt buộc ghi</option>
              </select>
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card mb-3">
            <div className="card-header fw-semibold">Đơn vị tiền</div>
            <div className="card-body" key={`units-${version}`}>
              <p className="small text-muted">Hệ số chỉ được là 1, 10, 100, 1.000, ... (cách viết tắt số tiền). Ký hiệu ¥ đứng trước số luôn là tiền Nhật.</p>
              {CURRENCIES.map((c) => (
                <div key={c}>
                  <div className="fw-semibold mb-1">{c === 'VND' ? 'Tiền Việt (đ)' : 'Tiền Nhật (¥)'}</div>
                  <UnitTable currency={c} units={draft.units[c]} onChange={(list) => set({ units: { ...draft.units, [c]: list } })} />
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header fw-semibold">Chạy thử với cấu hình đang sửa</div>
            <div className="card-body">
              <textarea className="form-control font-monospace mb-2" rows={4} value={sample} onChange={(e) => setSample(e.target.value)} />
              {checked && (
                <table className="table table-sm mb-0">
                  <tbody>
                    {preview.map((r) => {
                      const cur = r.currency || 'VND';
                      const fin = r.amount ? applyFormula(r.amount, r.type, cur, null, checked) : null;
                      return (
                        <tr key={r.lineNo} className={r.errors.length ? 'table-danger' : ''}>
                          <td>{r.name || <i className="text-muted">?</i>}</td>
                          <td>{r.errors.length ? <span className="text-danger small">{r.errors.join('; ')}</span>
                            : <span className={`badge ${r.type === 'thu' ? 'bg-success' : 'bg-danger'}`}>{r.type}</span>}</td>
                          <td className="text-end text-nowrap">
                            {fin && <>{money(fin.amount, cur)}{fin.percent ? <div className="small text-muted">gốc {money(r.amount, cur)}</div> : null}</>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

const TABS = [
  { key: 'accounts', label: 'Tài khoản người dùng' },
  { key: 'lottery', label: 'Công thức Đề · Lô · Xiên' },
  { key: 'config', label: 'Cấu hình đọc tin & công thức' },
];

export default function Admin() {
  const { user } = useAuth();
  const tabs = user.isRootAdmin ? TABS : user.role === 'admin' ? TABS.filter((item) => item.key !== 'accounts') : TABS.filter((item) => item.key === 'lottery');
  const [tab, setTab] = useState(() => { try { const saved = localStorage.getItem('stc_admin_tab'); return TABS.some((t) => t.key === saved) ? saved : 'lottery'; } catch { return 'lottery'; } });
  const choose = (k) => { setTab(k); try { localStorage.setItem('stc_admin_tab', k); } catch { /* bỏ qua */ } };
  useEffect(() => { if (!tabs.some((item) => item.key === tab)) setTab('lottery'); }, [tabs, tab]);
  return (
    <>
      <h4 className="mb-3">{user.role === 'admin' ? 'Quản trị' : 'Công thức Đề · Lô'}</h4>
      <ul className="nav nav-tabs mb-3">
        {tabs.map((t) => (
          <li className="nav-item" key={t.key}>
            <button className={`nav-link ${tab === t.key ? 'active' : ''}`} onClick={() => choose(t.key)}>{t.label}</button>
          </li>
        ))}
      </ul>
      {tab === 'lottery' && <LotteryFormulaEditor />}
      {tab === 'accounts' && user.isRootAdmin && <UserAccounts />}
      {tab === 'config' && <ConfigEditor />}
    </>
  );
}
