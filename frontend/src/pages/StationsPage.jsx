import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import BookingForm from '../components/stations/BookingForm';
import usePortUpdates from '../components/stations/usePortUpdates';

const STATUS = {
  idle: { label: 'Trống', color: '#2e7d32' },
  charging: { label: 'Đang sạc', color: '#1565c0' },
  fault: { label: 'Lỗi', color: '#c62828' },
  offline: { label: 'Mất kết nối', color: '#757575' },
  maintenance: { label: 'Bảo trì', color: '#ef6c00' },
};

function portState(port) {
  if (port.serviceStatus === 'maintenance') return 'maintenance';
  if (!port.online) return 'offline';
  return port.status;
}

function PortBadge({ port }) {
  const s = STATUS[portState(port)] ?? STATUS.offline;
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '2px 10px',
        border: '2px solid currentColor',
        color: s.color,
        fontWeight: 600,
        transition: 'color 0.3s',
      }}
    >
      {s.label}
    </span>
  );
}

export default function StationsPage() {
  const [stations, setStations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [bookingPortId, setBookingPortId] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/stations')
      .then(setStations)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function openStation(id) {
    setError('');
    setBookingPortId(null);
    try {
      setSelected(await api.get(`/stations/${id}`));
    } catch (err) {
      setError(err.message);
    }
  }

  // port:update: cập nhật cổng trong cả danh sách lẫn trạm đang mở
  const applyUpdate = useCallback(({ portId, status, online }) => {
    const patch = (ports) => ports?.map((p) => (p.id === portId ? { ...p, status, online } : p));
    setStations((list) => list.map((st) => ({ ...st, ports: patch(st.ports) })));
    setSelected((st) => (st ? { ...st, ports: patch(st.ports) } : st));
  }, []);
  usePortUpdates(applyUpdate);

  return (
    <>
      <Card className="app-head">
        <h1 className="app-title">Trạm sạc</h1>
        <p className="app-lead">Trạng thái cổng cập nhật trực tiếp. Chọn trạm để đặt chỗ.</p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {loading && <p>Đang tải…</p>}
      {!loading && stations.length === 0 && !error && <p>Chưa có trạm nào.</p>}

      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', marginTop: '1rem' }}>
        {stations.map((st) => {
          const free = st.ports?.filter((p) => portState(p) === 'idle').length ?? 0;
          return (
            <Card key={st.id}>
              <h2>{st.name}</h2>
              <p className="app-lead">
                {free}/{st.ports?.length ?? 0} cổng trống
              </p>
              <Button variant="secondary" onClick={() => openStation(st.id)}>
                Xem cổng
              </Button>
            </Card>
          );
        })}
      </div>

      {selected && (
        <div style={{ marginTop: '1rem' }}>
        <Card className="app-head">
          <h2 className="app-title">{selected.name}</h2>
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '0.75rem' }}>
            {selected.ports.map((p) => (
              <li key={p.id}>
                <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>Cổng {p.portNumber}</strong>
                  <PortBadge port={p} />
                  {p.serviceStatus !== 'maintenance' && (
                    <Button variant="secondary" onClick={() => setBookingPortId(bookingPortId === p.id ? null : p.id)}>
                      {bookingPortId === p.id ? 'Đóng' : 'Đặt chỗ'}
                    </Button>
                  )}
                </div>
                {bookingPortId === p.id && <BookingForm port={p} />}
              </li>
            ))}
          </ul>
        </Card>
        </div>
      )}
    </>
  );
}
