import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import PasswordInput from '../components/PasswordInput.jsx';

export default function Login() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ username: '', password: '', code: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.username.trim()) return setError('Vui lòng nhập Tài khoản.');
    if (!form.password) return setError('Vui lòng nhập Mật khẩu.');
    setBusy(true);
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: form });
      setUser(user);
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.message || 'Không đăng nhập được, bạn vui lòng thử lại');
      setForm((f) => ({ ...f, code: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-form" onSubmit={submit} noValidate>
        <h1>Đăng nhập</h1>
        <div className="mb-2">
          <label htmlFor="username" className="form-label">Tên đăng nhập:</label>
          <input id="username" className="form-control" placeholder="Tài khoản" autoComplete="username"
            value={form.username} onChange={set('username')} autoFocus />
        </div>
        <div className="mb-2">
          <label htmlFor="password" className="form-label">Mật khẩu:</label>
          <PasswordInput id="password" placeholder="Mật khẩu" autoComplete="current-password"
            value={form.password} onChange={set('password')} />
        </div>
        <div className="mb-3">
          <label htmlFor="code" className="form-label">Mã xác thực:</label>
          <input id="code" className="form-control" placeholder="Mã xác thực" inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\D/g, '') })} />
          <div className="form-text">Bỏ trống nếu chưa bật xác thực 2 lớp.</div>
        </div>
        {error && <div className="alert alert-danger py-2 small">{error}</div>}
        <div className="text-center">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <span className="spinner-border spinner-border-sm me-1" /> : null}
            Đăng nhập
          </button>
        </div>
      </form>
    </div>
  );
}
