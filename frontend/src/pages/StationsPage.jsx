import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import BookingForm from '../components/stations/BookingForm';
import StationMap from '../components/stations/StationMap';

// Cùng cách tính với StationDashboardPage để 2 trang hiện giống nhau
function portState(port) {
  if (port.serviceStatus === 'maintenance') return { text: 'Bảo trì', tone: 'down' };
  if (!port.online) return { text: 'Mất kết nối', tone: 'down' };
  if (port.status === 'fault') return { text: 'Lỗi thiết bị', tone: 'down' };
  if (port.status === 'charging') return { text: 'Đang sạc', tone: 'busy' };
  return { text: 'Đang trống', tone: 'free' };
}

export default function StationsPage() {
  const [stations, setStations] = useState(null);
  const [selected, setSelected] = useState(null);
  const [bookingPort, setBookingPort] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/stations')
      .then(setStations)
      .catch((err) => {
        setStations([]);
        setError(err.message);
      });
  }, []);

  async function openStation(id) {
    setError('');
    setBookingPort(null);
    try {
      setSelected(await api.get(`/stations/${id}`));
    } catch (err) {
      setError(err.message);
    }
  }

  // port:update: cập nhật cổng trong cả danh sách lẫn trạm đang mở
  const applyUpdate = useCallback(({ portId, status, online }) => {
    const patch = (ports) => ports?.map((p) => (p.id === portId ? { ...p, status, online } : p));
    setStations((list) => list?.map((st) => ({ ...st, ports: patch(st.ports) })));
    setSelected((st) => (st ? { ...st, ports: patch(st.ports) } : st));
  }, []);
  useSocketEvent('port:update', applyUpdate);

  if (stations === null) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Trạm sạc</h1>
        <p className="app-lead">Trạng thái cổng cập nhật trực tiếp. Chọn trạm để đặt chỗ.</p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {stations.length === 0 && !error && <p className="form-note">Chưa có trạm nào đang hoạt động.</p>}

      {stations.length > 0 && (
        <StationMap
          stations={stations}
          freeCount={(st) => st.ports?.filter((p) => portState(p).tone === 'free').length ?? 0}
          selectedId={selected?.id}
          onSelect={openStation}
        />
      )}

      {stations.length > 0 && (
        <section className="board" aria-label="Danh sách trạm">
          <div className="board__head">
            <h2 className="board__title">Danh sách trạm</h2>
            <span className="board__live">Cập nhật trực tiếp</span>
          </div>
          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Trạm</th>
                <th scope="col" className="num">
                  Cổng trống
                </th>
                <th scope="col" className="num">
                  <span className="visually-hidden">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {stations.map((st) => {
                const free = st.ports?.filter((p) => portState(p).tone === 'free').length ?? 0;
                return (
                  <tr key={st.id}>
                    <td className="board__port">{st.name}</td>
                    <td className={`num state state--${free > 0 ? 'free' : 'down'}`}>
                      {free}/{st.ports?.length ?? 0}
                    </td>
                    <td className="num">
                      <Button variant="secondary" className="btn--sm" onClick={() => openStation(st.id)}>
                        Xem cổng
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {selected && (
        <div className="app-split">
          <section className="board" aria-label={`Cổng sạc ${selected.name}`}>
            <div className="board__head">
              <h2 className="board__title">{selected.name}</h2>
              <span className="board__live">Cập nhật trực tiếp</span>
            </div>
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Cổng</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col" className="num">
                    <span className="visually-hidden">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {selected.ports.map((p) => {
                  const state = portState(p);
                  return (
                    <tr key={p.id} className={state.tone === 'down' ? 'board__row--down' : undefined}>
                      <td className="board__port">Cổng {p.portNumber}</td>
                      <td className={`state state--${state.tone}`}>{state.text}</td>
                      <td className="num">
                        {p.serviceStatus !== 'maintenance' && (
                          <Button
                            variant={bookingPort?.id === p.id ? 'primary' : 'secondary'}
                            className="btn--sm"
                            onClick={() => setBookingPort(bookingPort?.id === p.id ? null : p)}
                          >
                            {bookingPort?.id === p.id ? 'Đang chọn' : 'Đặt chỗ'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {bookingPort ? (
            <BookingForm key={bookingPort.id} port={bookingPort} stationName={selected.name} />
          ) : (
            <p className="form-note">Chọn "Đặt chỗ" ở một cổng để chọn giờ và trả cọc.</p>
          )}
        </div>
      )}
    </div>
  );
}
