import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../App.jsx';

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const links = [
    { to: '/', label: 'Khách hàng', icon: '👥', end: true },
    { to: '/don-hang', label: 'Tính tiền', icon: '🧮' },
    { to: '/tien-nhat', label: 'Tiền Nhật', icon: '¥' },
    { to: '/ket-qua', label: 'Kết quả', icon: '🏆' },
    { to: '/report', label: 'Báo cáo', icon: '📊' },
    { to: '/changepass', label: 'Tài khoản', icon: '⚙' },
    ...(user.role === 'admin' ? [{ to: '/admin', label: 'Quản trị', icon: '🛡' }] : []),
  ];

  return (
    <>
      <nav className="navbar navbar-expand-lg navbar-dark app-navbar no-print">
        <div className="container app-navbar-inner">
          <NavLink className="navbar-brand app-brand" to="/" onClick={close}><span className="app-brand-mark">88</span><span><strong>Sổ 88</strong><small>Quản lý & đối chứng</small></span></NavLink>
          <button className="navbar-toggler app-menu-button" type="button" aria-label={open ? 'Đóng menu' : 'Mở menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="navbar-toggler-icon" />
          </button>
          <div className={`collapse navbar-collapse app-navbar-menu${open ? ' show' : ''}`}>
            <ul className="navbar-nav app-nav-links me-auto">
              {links.map((link) => <li className="nav-item" key={link.to}><NavLink className="nav-link app-nav-link" to={link.to} end={link.end} onClick={close}><span className="app-nav-icon">{link.icon}</span><span>{link.label}</span></NavLink></li>)}
            </ul>
            <div className="app-user-panel">
              <span className="app-user-avatar">{user.username.slice(0, 1).toUpperCase()}</span>
              <span className="app-user-name"><small>Đang đăng nhập</small><strong>{user.username}</strong></span>
              <button className="btn app-logout-button" onClick={logout}>Đăng xuất</button>
            </div>
          </div>
        </div>
      </nav>
      <main className="container py-3">
        <Outlet />
      </main>
    </>
  );
}
