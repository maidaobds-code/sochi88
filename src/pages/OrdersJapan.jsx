import { useSearchParams } from 'react-router-dom';
import { today } from '../format.js';
import DateNav from '../components/DateNav.jsx';
import OrderLotteryCheck from '../components/OrderLotteryCheck.jsx';

export default function OrdersJapan() {
  const [params, setParams] = useSearchParams();
  const date = params.get('date') || today();
  const historyId = params.get('historyId');
  return <>
    <div className="mb-3">
      <h4 className="mb-1">Tính tiền Nhật (¥)</h4>
      <div className="text-secondary small">Nhập Đề, Lô, Lô xiên bằng man, sen hoặc yên và tự động đối chứng kết quả.</div>
    </div>
    <div className="mb-3"><DateNav date={date} onChange={(d) => setParams({ date: d })} /></div>
    <OrderLotteryCheck date={date} currency="JPY" historyId={historyId} />
  </>;
}
