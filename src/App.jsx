import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api.js';
import { DEFAULT_CONFIG } from './shared/config.js';
import { createParser } from './parseMessages.js';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Customers from './pages/Customers.jsx';
import CustomerDetail from './pages/CustomerDetail.jsx';
import Report from './pages/Report.jsx';
import Account from './pages/Account.jsx';
import Admin from './pages/Admin.jsx';
import Orders from './pages/Orders.jsx';
import Lottery from './pages/Lottery.jsx';
import OrdersJapan from './pages/OrdersJapan.jsx';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

function RequireAuth({ children, admin }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/dangnhap" replace state={{ from: location.pathname }} />;
  if (admin && user.role !== 'admin') return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = đang kiểm tra
  const [config, setConfig] = useState(DEFAULT_CONFIG);

  const refresh = useCallback(async () => {
    try {
      const { user } = await api('/auth/me');
      setUser(user);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    refresh();
    const onExpired = () => setUser(null);
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [refresh]);

  // Tải cấu hình chung (từ khóa, đơn vị, công thức) sau khi đăng nhập
  useEffect(() => {
    if (user) api('/config').then((d) => setConfig(d.config)).catch(() => {});
  }, [user]);

  const parser = useMemo(() => createParser(config), [config]);

  const logout = async () => {
    await api('/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    setUser(null);
  };

  if (user === undefined) {
    return <div className="d-flex justify-content-center p-5"><div className="spinner-border text-primary" /></div>;
  }

  return (
    <AuthContext.Provider value={{ user, setUser, refresh, logout, config, setConfig, parser }}>
      <Routes>
        <Route path="/dangnhap" element={user ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/login" element={<Navigate to="/dangnhap" replace />} />
        <Route element={<RequireAuth><Layout /></RequireAuth>}>
          <Route path="/" element={<Customers />} />
          <Route path="/customers/:customerId" element={<CustomerDetail />} />
          <Route path="/customers/:customerId/:date" element={<CustomerDetail />} />
          <Route path="/don-hang" element={<Orders />} />
          <Route path="/tien-nhat" element={<OrdersJapan />} />
          <Route path="/report" element={<Report />} />
          <Route path="/ket-qua" element={<Lottery />} />
          <Route path="/changepass" element={<Account />} />
          <Route path="/admin" element={<RequireAuth admin><Admin /></RequireAuth>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthContext.Provider>
  );
}
