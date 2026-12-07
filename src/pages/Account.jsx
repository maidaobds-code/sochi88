import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import PasswordInput from '../components/PasswordInput.jsx';

function ChangePassword() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (form.newPassword !== form.confirm) return setMsg({ type: 'danger', text: 'Mật khẩu nhập lại không khớp.' });
    try {
      await api('/auth/change-password', { method: 'POST', body: form });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      setMsg({ type: 'success', text: 'Đã đổi mật khẩu thành công.' });
    } catch (err) { setMsg({ type: 'danger', text: err.message }); }
  };

  return (
    <form onSubmit={submit}>
      <div className="mb-2"><label className="form-label">Mật khẩu hiện tại</label>
        <PasswordInput autoComplete="current-password" value={form.currentPassword} onChange={set('currentPassword')} required /></div>
      <div className="mb-2"><label className="form-label">Mật khẩu mới (ít nhất 8 ký tự)</label>
        <PasswordInput autoComplete="new-password" value={form.newPassword} onChange={set('newPassword')} minLength={8} required /></div>
      <div className="mb-3"><label className="form-label">Nhập lại mật khẩu mới</label>
        <PasswordInput autoComplete="new-password" value={form.confirm} onChange={set('confirm')} minLength={8} required /></div>
      {msg && <div className={`alert alert-${msg.type} py-2 small`}>{msg.text}</div>}
      <button className="btn btn-primary">Đổi mật khẩu</button>
    </form>
  );
}

function TwoFactor() {
  const { user, refresh } = useAuth();
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null);

  const start = async () => {
    try { setSetup(await api('/auth/2fa/setup', { method: 'POST', body: {} })); setMsg(null); }
    catch (err) { setMsg({ type: 'danger', text: err.message }); }
  };

  const confirm = async (action) => {
    try {
      await api(`/auth/2fa/${action}`, { method: 'POST', body: { code } });
      setSetup(null);
      setCode('');
      await refresh();
      setMsg({ type: 'success', text: action === 'enable' ? 'Đã bật mã xác thực. Lần sau đăng nhập cần nhập mã 6 số.' : 'Đã tắt mã xác thực.' });
    } catch (err) { setMsg({ type: 'danger', text: err.message }); }
  };

  const codeInput = (
    <input className="form-control mb-2" style={{ maxWidth: 200 }} placeholder="Mã 6 số" inputMode="numeric" maxLength={6}
      value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
  );

  return (
    <>
      <p className="mb-2">Trạng thái: {user.totpEnabled
        ? <span className="badge bg-success">Đang bật</span>
        : <span className="badge bg-secondary">Chưa bật</span>}</p>

      {user.totpEnabled ? (
        <>
          <p className="small text-muted">Nhập mã hiện tại trong ứng dụng xác thực để tắt.</p>
          {codeInput}
          <button className="btn btn-outline-danger" onClick={() => confirm('disable')}>Tắt mã xác thực</button>
        </>
      ) : !setup ? (
        <>
          <p className="small text-muted">Dùng Google Authenticator, Microsoft Authenticator hoặc Authy để tạo mã 6 số khi đăng nhập.</p>
          <button className="btn btn-outline-primary" onClick={start}>Bật mã xác thực</button>
        </>
      ) : (
        <>
          <p className="small">1. Quét mã QR bằng ứng dụng xác thực (hoặc nhập khóa thủ công):</p>
          <img src={setup.qr} alt="Mã QR xác thực" width={180} height={180} className="border rounded mb-2" />
          <div className="mb-3"><code className="user-select-all">{setup.secret.match(/.{1,4}/g).join(' ')}</code></div>
          <p className="small">2. Nhập mã 6 số đang hiển thị trong ứng dụng:</p>
          {codeInput}
          <button className="btn btn-primary" onClick={() => confirm('enable')}>Xác nhận bật</button>
        </>
      )}
      {msg && <div className={`alert alert-${msg.type} py-2 small mt-3 mb-0`}>{msg.text}</div>}
    </>
  );
}

function HistorySharing() {
  const [settings, setSettings] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { api('/history-sharing').then(setSettings).catch((e) => setMsg({ type: 'danger', text: e.message })); }, []);
  const update = async (mode) => {
    try {
      const saved = await api('/history-sharing', { method: 'PUT', body: { mode } });
      setSettings((current) => ({ ...current, ...saved }));
      setMsg({ type: 'success', text: 'Đã lưu chế độ chia sẻ lịch sử.' });
    } catch (e) { setMsg({ type: 'danger', text: e.message }); }
  };
  if (!settings && !msg) return <div className="text-center"><span className="spinner-border spinner-border-sm" /></div>;
  return <>
    <p className="small text-muted">Chọn cách chia sẻ lịch sử tính tiền với tài khoản bố. Mặc định là chọn riêng từng khách.</p>
    <div className="d-grid gap-2">
      <label className="border rounded p-2"><input className="form-check-input me-2" type="radio" checked={settings?.mode !== 'all'} onChange={() => update('selected')} />Tùy chọn từng khách (mặc định)</label>
      <label className="border rounded p-2"><input className="form-check-input me-2" type="radio" checked={settings?.mode === 'all'} onChange={() => update('all')} />Chia sẻ tất cả khách hàng</label>
    </div>
    {!settings?.parentUsername && <div className="small text-secondary mt-2">Tài khoản này chưa được gán tài khoản bố.</div>}
    {settings?.parentUsername && <div className="small text-secondary mt-2">Tài khoản bố: <strong>{settings.parentUsername}</strong></div>}
    {msg && <div className={`alert alert-${msg.type} py-2 small mt-2 mb-0`}>{msg.text}</div>}
  </>;
}

export default function Account() {
  return (
    <>
      <h4 className="mb-3">Tài khoản</h4>
      <div className="row g-3">
        <div className="col-md-6"><div className="card"><div className="card-header fw-semibold">Đổi mật khẩu</div><div className="card-body"><ChangePassword /></div></div></div>
        <div className="col-md-6"><div className="card"><div className="card-header fw-semibold">Mã xác thực (2 lớp)</div><div className="card-body"><TwoFactor /></div></div></div>
        <div className="col-md-6"><div className="card"><div className="card-header fw-semibold">Chia sẻ lịch sử tính tiền</div><div className="card-body"><HistorySharing /></div></div></div>
      </div>
    </>
  );
}
