import { useEffect, useState } from 'react';
import { api } from '../api/client';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';

const STATUS_LABEL = {
  pending: 'Chờ trả cọc',
  confirmed: 'Đã cọc',
  checked_in: 'Đã check-in',
  completed: 'Hoàn thành',
  cancelled: 'Đã huỷ',
  no_show: 'Không đến',
};

const fmt = (iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

// Tài xế huỷ được pending bất cứ lúc nào, confirmed trước giờ bắt đầu (contracts.md mục 4)
function canCancel(b) {
  if (b.status === 'pending') return true;
  return b.status === 'confirmed' && new Date(b.startTime) > new Date();
}

export default function BookingsPage() {
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  async function load() {
    try {
      const data = await api.get('/bookings/me');
      setBookings([...data].sort((a, b) => new Date(b.startTime) - new Date(a.startTime)));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function cancel(b) {
    const warn =
      b.status === 'confirmed' && new Date(b.startTime) - Date.now() < 2 * 60 * 60 * 1000
        ? 'Huỷ sát giờ (dưới 2 giờ) sẽ mất cọc. '
        : '';
    if (!window.confirm(`${warn}Huỷ đặt chỗ #${b.id}?`)) return;
    setError('');
    setBusyId(b.id);
    try {
      const updated = await api.patch(`/bookings/${b.id}/cancel`, {});
      setBookings((list) => list.map((x) => (x.id === b.id ? updated : x)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <Card className="app-head">
        <h1 className="app-title">Đặt chỗ của tôi</h1>
        <p className="app-lead">Đưa mã check-in cho quản lý trạm khi tới nơi.</p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {loading && <p>Đang tải…</p>}
      {!loading && bookings.length === 0 && !error && <p>Bạn chưa có đặt chỗ nào.</p>}

      <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
        {bookings.map((b) => (
          <Card key={b.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
              <div>
                <h2>
                  #{b.id} · Cổng {b.portId}
                </h2>
                <p>
                  {fmt(b.startTime)} – {fmt(b.endTime)}
                </p>
                <p>
                  Trạng thái: <strong>{STATUS_LABEL[b.status] ?? b.status}</strong>
                  {b.status === 'pending' && b.holdExpiresAt && <> (giữ chỗ tới {fmt(b.holdExpiresAt)})</>}
                </p>
                {b.cancelReason && <p className="app-lead">Lý do huỷ: {b.cancelReason}</p>}
              </div>
              <div style={{ textAlign: 'right' }}>
                {b.checkInCode && (
                  <p>
                    Mã check-in
                    <br />
                    <strong style={{ fontSize: '2rem', letterSpacing: '0.2em' }}>{b.checkInCode}</strong>
                  </p>
                )}
                {canCancel(b) && (
                  <Button variant="secondary" disabled={busyId === b.id} onClick={() => cancel(b)}>
                    {busyId === b.id ? 'Đang huỷ…' : 'Huỷ'}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
