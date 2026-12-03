import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../App.jsx';

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <>
      <nav className="navbar navbar-expand-md navbar-dark bg-primary no-print">
        <div className="container">
          <NavLink className="navbar-brand fw-semibold" to="/" onClick={close}>Sổ Thu Chi</NavLink>
          <button className="navbar-toggler" type="button" aria-label="Mở menu" onClick={() => setOpen(!open)}>
            <span className="navbar-toggler-icon" />
          </button>
          <div className={`collapse navbar-collapse${open ? ' show' : ''}`}>
            <ul className="navbar-nav me-auto">
              <li className="nav-item"><NavLink className="nav-link" to="/" end onClick={close}>Khách hàng</NavLink></li>
              <li className="nav-item"><NavLink className="nav-link" to="/don-hang" onClick={close}>Tính tiền</NavLink></li>
              <li className="nav-item"><NavLink className="nav-link" to="/tien-nhat" onClick={close}>Tiền Nhật</NavLink></li>
              <li className="nav-item"><NavLink className="nav-link" to="/report" onClick={close}>Báo cáo</NavLink></li>
              <li className="nav-item"><NavLink className="nav-link" to="/ket-qua" onClick={close}>Kết quả</NavLink></li>
              <li className="nav-item"><NavLink className="nav-link" to="/changepass" onClick={close}>Tài khoản</NavLink></li>
              {user.role === 'admin' && (
                <li className="nav-item"><NavLink className="nav-link" to="/admin" onClick={close}>Quản trị</NavLink></li>
              )}
            </ul>
            <div className="d-flex align-items-center gap-2 text-white">
              <span className="small">{user.username}</span>
              <button className="btn btn-sm btn-outline-light" onClick={logout}>Đăng xuất</button>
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
