import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import ChatAssistant from '../components/assistant/ChatAssistant';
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

const freeCount = (st) => st.ports?.filter((p) => portState(p).tone === 'free').length ?? 0;

export default function StationsPage() {
  const [stations, setStations] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [bookingPortId, setBookingPortId] = useState(null);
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

  // Một nguồn dữ liệu: trạm đang mở lấy từ danh sách, tải lại thì ghi đè vào danh sách,
  // để bản đồ, danh sách và bảng cổng không bao giờ lệch nhau
  const selected = stations?.find((s) => s.id === selectedId) ?? null;
  const bookingPort = selected?.ports.find((p) => p.id === bookingPortId) ?? null;

  async function openStation(id) {
    setError('');
    setBookingPortId(null);
    setSelectedId(id);
    try {
      const fresh = await api.get(`/stations/${id}`);
      setStations((list) => list.map((s) => (s.id === id ? fresh : s)));
    } catch (err) {
      setError(err.message);
    }
  }

  function closeStation() {
    setSelectedId(null);
    setBookingPortId(null);
  }

  // port:update: cập nhật cổng trong danh sách, kéo theo bản đồ và bảng cổng
  const applyUpdate = useCallback(({ portId, status, online }) => {
    const patch = (ports) => ports?.map((p) => (p.id === portId ? { ...p, status, online } : p));
    setStations((list) => list?.map((st) => ({ ...st, ports: patch(st.ports) })));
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
        <p className="app-lead">Trạng thái cổng cập nhật trực tiếp. Chọn trạm trên bản đồ hoặc trong danh sách để đặt chỗ.</p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {stations.length === 0 && !error && <p className="form-note">Chưa có trạm nào đang hoạt động.</p>}

      {stations.length > 0 && (
        <div className="app-split app-split--map">
          <StationMap stations={stations} freeCount={freeCount} selectedId={selectedId} onSelect={openStation} />

          <div className="app-stack">
            {selected ? (
              <section className="board" aria-label={`Cổng sạc ${selected.name}`}>
                <div className="board__head on-ink">
                  <h2 className="board__title">{selected.name}</h2>
                  <Button variant="secondary" className="btn--sm" onClick={closeStation}>
                    Tất cả trạm
                  </Button>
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
                      const chosen = bookingPortId === p.id;
                      return (
                        <tr key={p.id} className={state.tone === 'down' ? 'board__row--down' : undefined}>
                          <td className="board__port">Cổng {p.portNumber}</td>
                          <td className={`state state--${state.tone}`}>{state.text}</td>
                          <td className="num">
                            <Button
                              variant={chosen ? 'primary' : 'secondary'}
                              className="btn--sm"
                              disabled={state.tone === 'down'}
                              aria-pressed={chosen}
                              onClick={() => setBookingPortId(chosen ? null : p.id)}
                            >
                              {chosen ? 'Đang chọn' : 'Đặt chỗ'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {selected.ports.some((p) => portState(p).tone === 'down') && (
                  <p className="board__note">Cổng mất kết nối, lỗi hoặc bảo trì tạm thời không đặt được.</p>
                )}
                {!bookingPort && selected.ports.some((p) => portState(p).tone !== 'down') && (
                  <p className="board__note">Chọn "Đặt chỗ" ở một cổng để chọn giờ và trả cọc.</p>
                )}
              </section>
            ) : (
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
                      const free = freeCount(st);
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

            {bookingPort && <BookingForm key={bookingPort.id} port={bookingPort} stationName={selected.name} />}
          </div>
        </div>
      )}
      <ChatAssistant />
    </div>
  );
}
