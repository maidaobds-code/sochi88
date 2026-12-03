import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { CURRENCIES, CURRENCY_LABEL, money } from '../format.js';
import { normalize, splitAliases } from '../shared/order.js';
import Modal from '../components/Modal.jsx';

const EMPTY = { name: '', code: '', aliases: '', unit: '', price: '', currency: 'VND', stock: '' };

function ProductForm({ initial, onSave, onClose }) {
  const [form, setForm] = useState({ ...EMPTY, ...initial, price: initial.price ?? '', stock: initial.stock ?? '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e?.preventDefault();
    try {
      await onSave({ ...form, price: String(form.price).replace(/[.,\s]/g, ''), stock: String(form.stock).trim() });
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal title={initial.id ? 'Sửa sản phẩm' : 'Thêm sản phẩm'} onClose={onClose}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Đóng lại</button><button className="btn btn-primary" onClick={submit}>Lưu lại</button></>}>
      <form onSubmit={submit}>
        <div className="mb-2"><label className="form-label">Tên sản phẩm</label>
          <input className="form-control" value={form.name} onChange={set('name')} autoFocus placeholder="vd: Coca Cola" /></div>
        <div className="mb-2"><label className="form-label">Viết tắt</label>
          <input className="form-control" value={form.aliases} onChange={set('aliases')} placeholder="vd: cc, coca, cô ca" />
          <div className="form-text">Cách nhau bằng dấu phẩy. Khách ghi viết tắt (có dấu hay không dấu đều được) là app hiểu sản phẩm này.</div></div>
        <div className="row g-2 mb-2">
          <div className="col-6"><label className="form-label">Mã (không bắt buộc)</label>
            <input className="form-control" value={form.code} onChange={set('code')} placeholder="vd: COCA" /></div>
          <div className="col-6"><label className="form-label">Đơn vị tính</label>
            <input className="form-control" value={form.unit} onChange={set('unit')} placeholder="lon, thùng, gói..." /></div>
        </div>
        <div className="row g-2 mb-2">
          <div className="col-7"><label className="form-label">Đơn giá</label>
            <input className="form-control" inputMode="numeric" value={form.price} onChange={set('price')} /></div>
          <div className="col-5"><label className="form-label">Loại tiền</label>
            <select className="form-select" value={form.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
            </select></div>
        </div>
        <div className="mb-2"><label className="form-label">Tồn kho</label>
          <input className="form-control" inputMode="numeric" value={form.stock} onChange={set('stock')} placeholder="Để trống nếu không theo dõi tồn kho" /></div>
        {error && <div className="alert alert-danger py-2 small mb-0">{error}</div>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function Products() {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try { setProducts((await api('/products')).products); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const q = normalize(query);
    return (products || []).filter((p) => !q || normalize(p.name).includes(q) || normalize(p.code).includes(q) || normalize(p.aliases).includes(q));
  }, [products, query]);

  const save = async (form) => {
    if (form.id) await api(`/products/${form.id}`, { method: 'PUT', body: form });
    else await api('/products', { method: 'POST', body: form });
    setEditing(null);
    load();
  };

  const remove = async (p) => {
    if (!window.confirm(`Xóa sản phẩm "${p.name}"? Đơn hàng cũ vẫn giữ tên và giá đã bán.`)) return;
    try { await api(`/products/${p.id}`, { method: 'DELETE', body: {} }); load(); } catch (e) { setError(e.message); }
  };

  return (
    <>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <h4 className="mb-0">Sản phẩm</h4>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing({})}>+ Thêm sản phẩm</button>
      </div>
      <input className="form-control form-control-sm mb-3" style={{ maxWidth: 280 }} placeholder="Tìm theo tên, mã, viết tắt..."
        value={query} onChange={(e) => setQuery(e.target.value)} />
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {!products ? <div className="text-center p-4"><div className="spinner-border text-primary" /></div>
        : list.length === 0 ? <div className="alert alert-light border text-center">{products.length ? 'Không có sản phẩm phù hợp.' : 'Chưa có sản phẩm nào. Bấm "Thêm sản phẩm" để bắt đầu.'}</div>
        : (
          <div className="table-responsive bg-white border rounded">
            <table className="table table-hover mb-0">
              <thead className="table-light"><tr><th>Tên sản phẩm</th><th>Mã / Viết tắt</th><th className="text-end">Đơn giá</th><th className="text-end">Tồn kho</th><th style={{ width: 110 }} /></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id}>
                    <td className="fw-semibold">{p.name}</td>
                    <td className="small">
                      {p.code && <span className="badge text-bg-secondary me-1">{p.code}</span>}
                      {splitAliases(p.aliases).map((a) => <span key={a} className="badge text-bg-light border me-1">{a}</span>)}
                    </td>
                    <td className="text-end text-nowrap">{money(p.price, p.currency)}{p.unit && <span className="text-muted small"> / {p.unit}</span>}</td>
                    <td className={`text-end ${p.stock === 0 ? 'text-danger fw-semibold' : ''}`}>{p.stock === null ? <span className="text-muted">–</span> : p.stock}</td>
                    <td className="text-end text-nowrap">
                      <button className="btn btn-sm btn-outline-secondary me-1" onClick={() => setEditing(p)}>Sửa</button>
                      <button className="btn btn-sm btn-outline-danger" onClick={() => remove(p)}>Xóa</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {editing && <ProductForm initial={editing} onSave={save} onClose={() => setEditing(null)} />}
    </>
  );
}
