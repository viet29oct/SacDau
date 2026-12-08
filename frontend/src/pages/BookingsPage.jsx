import { useEffect, useState } from 'react';
import { api } from '../api/client';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import ChatAssistant from '../components/assistant/ChatAssistant';

const STATUS_LABEL = {
  pending: 'Chờ trả cọc',
  confirmed: 'Đã cọc',
  checked_in: 'Đã check-in',
  completed: 'Hoàn thành',
  cancelled: 'Đã huỷ',
  no_show: 'Không đến',
};

// Tông màu dùng lại .state--* của bảng cổng
const STATUS_TONE = {
  pending: 'busy',
  confirmed: 'free',
  checked_in: 'free',
  completed: 'busy',
  cancelled: 'down',
  no_show: 'down',
};

// Lý do do backend đặt; owner/admin huỷ kèm lý do tự gõ thì hiện nguyên văn
const CANCEL_REASON = {
  payment_timeout: 'Hết 5 phút giữ chỗ mà chưa nhận được tiền cọc',
  driver_cancel: 'Bạn đã huỷ',
  staff_cancel: 'Quản lý trạm đã huỷ',
};

const fmt = (iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

// Tài xế huỷ được pending bất cứ lúc nào, confirmed trước giờ bắt đầu (contracts.md mục 4)
function canCancel(b) {
  if (b.status === 'pending') return true;
  return b.status === 'confirmed' && new Date(b.startTime) > new Date();
}

export default function BookingsPage() {
  const [bookings, setBookings] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // { id, action: 'pay' | 'cancel' }
  const [ports, setPorts] = useState({});

  async function load() {
    try {
      const [data, stations] = await Promise.all([api.get('/bookings/me'), api.get('/stations')]);
      setBookings([...data].sort((a, b) => new Date(b.startTime) - new Date(a.startTime)));
      // Booking chỉ có portId (id trong DB); tra tên trạm và số cổng từ danh sách trạm
      const map = {};
      for (const s of stations) for (const p of s.ports) map[p.id] = `${s.name} · Cổng ${p.portNumber}`;
      setPorts(map);
    } catch (err) {
      setBookings((list) => list ?? []);
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Dựng lại link VNPay của khoản cọc còn pending; hết 5 phút giữ chỗ thì backend báo lỗi
  async function pay(b) {
    setError('');
    setBusy({ id: b.id, action: 'pay' });
    try {
      const { paymentUrl } = await api.get(`/payments/${b.depositPaymentId}/checkout`);
      window.location.assign(paymentUrl);
    } catch (err) {
      setError(err.message);
      setBusy(null);
    }
  }

  async function cancel(b) {
    const warn =
      b.status === 'confirmed' && new Date(b.startTime) - Date.now() < 2 * 60 * 60 * 1000
        ? 'Huỷ sát giờ (dưới 2 giờ) sẽ mất cọc. '
        : '';
    if (!window.confirm(`${warn}Huỷ đặt chỗ #${b.id}?`)) return;
    setError('');
    setBusy({ id: b.id, action: 'cancel' });
    try {
      const updated = await api.patch(`/bookings/${b.id}/cancel`, {});
      setBookings((list) => list.map((x) => (x.id === b.id ? updated : x)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  if (bookings === null) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Đặt chỗ của tôi</h1>
        <p className="app-lead">Đưa mã check-in cho quản lý trạm khi tới nơi.</p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {bookings.length === 0 && !error && <p className="form-note">Bạn chưa có đặt chỗ nào.</p>}

      {bookings.length > 0 && (
        <section className="board" aria-label="Lịch đặt chỗ">
          <div className="board__head">
            <h2 className="board__title">Lịch đặt chỗ</h2>
          </div>
          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Lượt</th>
                <th scope="col">Trạm · cổng</th>
                <th scope="col">Giờ</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Mã check-in</th>
                <th scope="col" className="num">
                  <span className="visually-hidden">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => {
                const tone = STATUS_TONE[b.status] ?? 'busy';
                const isBusy = busy?.id === b.id;
                return (
                  <tr key={b.id} className={tone === 'down' ? 'board__row--down' : undefined}>
                    <td className="board__port">#{b.id}</td>
                    <td>{ports[b.portId] ?? 'Trạm đã ngừng hoạt động'}</td>
                    <td>
                      {fmt(b.startTime)} – {fmt(b.endTime)}
                    </td>
                    <td>
                      <span className={`state state--${tone}`}>{STATUS_LABEL[b.status] ?? b.status}</span>
                      {b.status === 'pending' && b.holdExpiresAt && (
                        <p className="form-note">Giữ chỗ tới {fmt(b.holdExpiresAt)}</p>
                      )}
                      {b.cancelReason && (
                        <p className="form-note">{CANCEL_REASON[b.cancelReason] ?? b.cancelReason}</p>
                      )}
                    </td>
                    <td>{b.checkInCode ? <span className="checkin-code">{b.checkInCode}</span> : '—'}</td>
                    <td className="num">
                      <div className="board__actions">
                        {b.status === 'pending' && b.depositPaymentId && (
                          <Button
                            className="btn--sm"
                            disabled={isBusy}
                            aria-busy={(isBusy && busy.action === 'pay') || undefined}
                            onClick={() => pay(b)}
                          >
                            {isBusy && busy.action === 'pay' ? 'Đang mở VNPay…' : 'Trả cọc'}
                          </Button>
                        )}
                        {canCancel(b) && (
                          <Button
                            variant="secondary"
                            className="btn--sm"
                            disabled={isBusy}
                            aria-busy={(isBusy && busy.action === 'cancel') || undefined}
                            onClick={() => cancel(b)}
                          >
                            {isBusy && busy.action === 'cancel' ? 'Đang huỷ…' : 'Huỷ'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <ChatAssistant />
    </div>
  );
}
