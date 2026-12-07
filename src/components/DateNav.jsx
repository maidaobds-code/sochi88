import { shiftDate, today, viDate } from '../format.js';

export default function DateNav({ date, onChange, compact = false }) {
  return (
    <div className={`date-nav d-flex align-items-center gap-2 flex-wrap${compact ? ' date-nav-compact' : ''}`}>
      <div className="btn-group">
        <button className="btn btn-outline-secondary btn-sm" onClick={() => onChange(shiftDate(date, -1))} aria-label="Ngày trước">‹</button>
        <input type="date" className="form-control form-control-sm" style={{ width: compact ? 132 : 150, borderRadius: 0 }}
          value={date} onChange={(e) => e.target.value && onChange(e.target.value)} />
        <button className="btn btn-outline-secondary btn-sm" onClick={() => onChange(shiftDate(date, 1))} aria-label="Ngày sau">›</button>
      </div>
      {date !== today() && (
        <button className="btn btn-link btn-sm p-0" onClick={() => onChange(today())}>Hôm nay</button>
      )}
      <span className="text-muted small">{viDate(date)}</span>
    </div>
  );
}
