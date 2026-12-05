import { useState } from 'react';

export default function PasswordInput({ className = 'form-control', ...props }) {
  const [visible, setVisible] = useState(false);
  return <div className="password-input-wrap">
    <input {...props} className={className} type={visible ? 'text' : 'password'} />
    <button type="button" className="password-toggle" onClick={() => setVisible((value) => !value)} aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} title={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>{visible ? '🙈' : '👁'}</button>
  </div>;
}
