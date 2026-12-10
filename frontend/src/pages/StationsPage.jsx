import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import { useAuth } from '../context/AuthContext';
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

// Bán kính lọc (km); khoảng cách tính đường chim bay từ vị trí trình duyệt (FEATURES.md)
const RADIUS_OPTIONS = [2, 5, 10, 20];

// Công thức haversine, đủ chính xác cho vài chục km
function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Vùng trống xuất từ plugin QGIS (gis/data/vung_trong.geojson, issue #28), chép vào frontend/public/
const GAPS_URL = `${import.meta.env.BASE_URL}vung_trong.geojson`;

const formatKm = (km) => `${km.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`;

// Link chỉ đường Google Maps; có vị trí thì gắn điểm đi, không thì Google tự lấy vị trí máy
function directionsUrl(dest, origin) {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`;
  return origin ? `${url}&origin=${origin.lat},${origin.lng}` : url;
}

export default function StationsPage() {
  const { user } = useAuth();
  const [stations, setStations] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [bookingPortId, setBookingPortId] = useState(null);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [radiusKm, setRadiusKm] = useState('');
  const [here, setHere] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState('');
  const isAdmin = user?.role === 'admin';
  const [showGaps, setShowGaps] = useState(false);
  const [gaps, setGaps] = useState(null);
  const [gapsError, setGapsError] = useState('');

  // Lớp vùng trống chỉ cho admin, tải lần đầu bật để tài xế không phải tải file
  useEffect(() => {
    if (!isAdmin || !showGaps || gaps) return;
    let cancelled = false;
    setGapsError('');
    fetch(GAPS_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        // File hỏng làm L.geoJSON ném lỗi lúc render, trắng cả trang, nên chặn ở đây
        if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('GeoJSON sai');
        if (!cancelled) setGaps(data);
      })
      .catch(() => {
        if (cancelled) return;
        setGapsError('Không tải được lớp vùng trống.');
        setShowGaps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, showGaps, gaps]);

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

  // Trả về Promise vị trí (null khi lỗi) để nút trên bản đồ biết lúc nào bay tới
  function locate() {
    if (!navigator.geolocation) {
      setLocateError('Trình duyệt không hỗ trợ lấy vị trí.');
      return Promise.resolve(null);
    }
    setLocating(true);
    setLocateError('');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const found = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
          setHere(found);
          setLocating(false);
          resolve(found);
        },
        () => {
          setLocateError('Không lấy được vị trí. Hãy cho phép trình duyệt truy cập vị trí rồi thử lại.');
          setLocating(false);
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 10000 },
      );
    });
  }

  if (stations === null) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  const withDistance = stations.map((st) => ({ ...st, distance: here ? distanceKm(here, st.location) : null }));
  const visible = withDistance
    .filter((st) => statusFilter === 'all' || (statusFilter === 'free' ? freeCount(st) > 0 : freeCount(st) === 0))
    .filter((st) => !radiusKm || !here || st.distance <= Number(radiusKm))
    .sort((a, b) => (here ? a.distance - b.distance : 0));
  const filtering = statusFilter !== 'all' || (radiusKm && here);

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Trạm sạc</h1>
        <p className="app-lead">Trạng thái cổng cập nhật trực tiếp. Chọn trạm trên bản đồ hoặc trong danh sách để đặt chỗ.</p>
        <div className="app-filters">
          <div className="field">
            <label htmlFor="status-filter" className="field__label">
              Trạng thái
            </label>
            <select
              id="status-filter"
              name="status-filter"
              className="field__input"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">Tất cả trạm</option>
              <option value="free">Còn cổng trống</option>
              <option value="full">Hết cổng trống</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="radius-filter" className="field__label">
              Khoảng cách
            </label>
            <select
              id="radius-filter"
              name="radius-filter"
              className="field__input"
              value={radiusKm}
              disabled={!here}
              onChange={(e) => setRadiusKm(e.target.value)}
            >
              <option value="">Mọi khoảng cách</option>
              {RADIUS_OPTIONS.map((km) => (
                <option key={km} value={km}>
                  Trong {km} km
                </option>
              ))}
            </select>
          </div>
          <Button variant="secondary" disabled={locating} aria-busy={locating || undefined} onClick={locate}>
            {locating ? 'Đang lấy vị trí…' : here ? 'Cập nhật vị trí' : 'Dùng vị trí của tôi'}
          </Button>
          {isAdmin && (
            <Button
              variant={showGaps ? 'primary' : 'secondary'}
              aria-pressed={showGaps}
              onClick={() => setShowGaps((on) => !on)}
            >
              {showGaps ? 'Ẩn vùng trống' : 'Hiện vùng trống'}
            </Button>
          )}
        </div>
        {gapsError && (
          <p className="form-error" role="alert">
            {gapsError}
          </p>
        )}
        {isAdmin && showGaps && gaps && (
          <p className="form-note">
            Vùng trống là kết quả plugin GIS lúc xuất file, không tự cập nhật khi thêm trạm; thêm trạm xong cần chạy lại
            plugin.
          </p>
        )}
        {locateError && (
          <p className="form-error" role="alert">
            {locateError}
          </p>
        )}
        {here && !locateError && <p className="form-note">Khoảng cách tính theo đường chim bay từ vị trí hiện tại.</p>}
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {stations.length === 0 && !error && <p className="form-note">Chưa có trạm nào đang hoạt động.</p>}

      {stations.length > 0 && (
        <div className="app-split app-split--map">
          <StationMap
            stations={visible}
            freeCount={freeCount}
            selectedId={selectedId}
            onSelect={openStation}
            here={here}
            onLocate={locate}
            locating={locating}
            gaps={isAdmin && showGaps ? gaps : null}
          />

          <div className="app-stack">
            {selected ? (
              <section className="board" aria-label={`Cổng sạc ${selected.name}`}>
                <div className="board__head on-ink">
                  <h2 className="board__title">{selected.name}</h2>
                  <div className="board__actions">
                    {selected.location && (
                      <a
                        className="btn btn--sm"
                        href={directionsUrl(selected.location, here)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Chỉ đường tới trạm trên Google Maps (mở tab mới)"
                      >
                        Chỉ đường
                      </a>
                    )}
                    <Button variant="secondary" className="btn--sm" onClick={closeStation}>
                      Tất cả trạm
                    </Button>
                  </div>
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
                              disabled={state.tone === 'down' || user?.role !== 'driver'}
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
                {user?.role !== 'driver' && (
                  <p className="board__note">Chỉ tài khoản tài xế đặt chỗ được.</p>
                )}
                {user?.role === 'driver' && !bookingPort && selected.ports.some((p) => portState(p).tone !== 'down') && (
                  <p className="board__note">Chọn "Đặt chỗ" ở một cổng để chọn giờ và trả cọc.</p>
                )}
              </section>
            ) : (
              <section className="board" aria-label="Danh sách trạm">
                <div className="board__head">
                  <h2 className="board__title">Danh sách trạm</h2>
                  <span className="board__live">
                    {filtering ? `${visible.length}/${stations.length} trạm` : 'Cập nhật trực tiếp'}
                  </span>
                </div>
                {visible.length === 0 ? (
                  <p className="board__note">Không có trạm nào khớp bộ lọc.</p>
                ) : (
                <table className="board__table">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      {here && (
                        <th scope="col" className="num">
                          Khoảng cách
                        </th>
                      )}
                      <th scope="col" className="num">
                        Cổng trống
                      </th>
                      <th scope="col" className="num">
                        <span className="visually-hidden">Thao tác</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((st) => {
                      const free = freeCount(st);
                      return (
                        <tr key={st.id}>
                          <td className="board__port">{st.name}</td>
                          {here && <td className="num">{formatKm(st.distance)}</td>}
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
                )}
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
