import { useState } from 'react';
import Modal from './Modal.jsx';
import { CURRENCIES, CURRENCY_LABEL } from '../format.js';

export default function CustomerForm({ initial, onSave, onClose }) {
  const [form, setForm] = useState({ name: '', phone: '', note: '', currency: 'VND', ...initial });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return setError('Vui lòng nhập Tên khách hàng!');
    setBusy(true);
    try {
      const pct = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().replace(',', '.'));
      await onSave({ ...form, thu_percent: pct(form.thu_percent), chi_percent: pct(form.chi_percent) });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={initial?.id ? 'Sửa khách hàng' : 'Thêm khách hàng'}
      onClose={onClose}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Đóng lại</button>
        <button className="btn btn-primary" onClick={submit} disabled={busy}>Lưu lại</button>
      </>}
    >
      <form onSubmit={submit}>
        <div className="mb-2">
          <label className="form-label">Tên khách hàng</label>
          <input className="form-control" value={form.name} onChange={set('name')} autoFocus placeholder="Nhập tên khách hàng..." />
        </div>
        <div className="mb-2">
          <label className="form-label">Loại tiền mặc định</label>
          <select className="form-select" value={form.currency} onChange={set('currency')}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
          </select>
          <div className="form-text">Dùng khi tin nhắn không ghi rõ đơn vị tiền.</div>
        </div>
        <div className="row g-2 mb-2">
          <div className="col-6">
            <label className="form-label">% riêng khi thu</label>
            <input className="form-control" inputMode="decimal" placeholder="Theo cài đặt chung"
              value={form.thu_percent ?? ''} onChange={set('thu_percent')} />
          </div>
          <div className="col-6">
            <label className="form-label">% riêng khi chi</label>
            <input className="form-control" inputMode="decimal" placeholder="Theo cài đặt chung"
              value={form.chi_percent ?? ''} onChange={set('chi_percent')} />
          </div>
          <div className="form-text mt-1">Ví dụ -5 = chiết khấu 5%, 2 = cộng thêm 2%. Để trống để dùng % chung ở trang Quản trị.</div>
        </div>
        <div className="mb-2">
          <label className="form-label">Số điện thoại</label>
          <input className="form-control" value={form.phone} onChange={set('phone')} inputMode="tel" />
        </div>
        <div className="mb-2">
          <label className="form-label">Ghi chú</label>
          <textarea className="form-control" rows={2} value={form.note} onChange={set('note')} />
        </div>
        {error && <div className="alert alert-danger py-2 small mb-0">{error}</div>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
