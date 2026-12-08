import { useState } from 'react';
import { api } from '../../api/client';
import Button from '../ui/Button';
import Input from '../ui/Input';

// <input type="datetime-local"> cần dạng YYYY-MM-DDTHH:mm theo giờ máy
function toLocalInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function BookingForm({ port, stationName }) {
  const [form, setForm] = useState(() => {
    const start = new Date(Date.now() + 10 * 60 * 1000);
    return {
      startTime: toLocalInput(start),
      endTime: toLocalInput(new Date(start.getTime() + 60 * 60 * 1000)),
    };
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await api.post('/bookings', {
        portId: port.id,
        startTime: new Date(form.startTime).toISOString(),
        endTime: new Date(form.endTime).toISOString(),
      });
      window.location.assign(data.paymentUrl);
    } catch (err) {
      setError(err.message ?? 'Đặt chỗ thất bại');
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="form-panel">
      <h2 className="app-subtitle">
        Đặt {stationName ? `${stationName} · ` : ''}Cổng {port.portNumber}
      </h2>
      <p className="form-note">Từ 15 phút tới 4 giờ, trong 6h–22h. Trả cọc qua VNPay trong 5 phút, quá hạn chỗ tự huỷ.</p>
      <Input
        id={`start-${port.id}`}
        label="Bắt đầu"
        type="datetime-local"
        required
        value={form.startTime}
        onChange={(e) => setForm({ ...form, startTime: e.target.value })}
      />
      <Input
        id={`end-${port.id}`}
        label="Kết thúc"
        type="datetime-local"
        required
        value={form.endTime}
        onChange={(e) => setForm({ ...form, endTime: e.target.value })}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
        {submitting ? 'Đang tạo…' : 'Đặt chỗ & trả cọc'}
      </Button>
    </form>
  );
}
