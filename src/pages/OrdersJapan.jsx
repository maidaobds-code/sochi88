import { useSearchParams } from 'react-router-dom';
import { today } from '../format.js';
import DateNav from '../components/DateNav.jsx';
import OrderLotteryCheck from '../components/OrderLotteryCheck.jsx';

export default function OrdersJapan() {
  const [params, setParams] = useSearchParams();
  const date = params.get('date') || today();
  const historyId = params.get('historyId');
  return <>
    <div className="mb-2"><DateNav compact date={date} onChange={(d) => setParams({ date: d })} /></div>
    <OrderLotteryCheck date={date} currency="JPY" historyId={historyId} />
  </>;
}
