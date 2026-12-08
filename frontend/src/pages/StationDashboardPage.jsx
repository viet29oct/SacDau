import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';

const SESSIONS_SHOWN = 10;
const ALERTS_SHOWN = 5;

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
const formatTime = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

const bookingLabel = {
  pending: 'Chờ cọc',
  confirmed: 'Đã cọc',
  checked_in: 'Đã check-in',
  completed: 'Đã hoàn thành',
  cancelled: 'Đã huỷ',
  no_show: 'Không đến',
};

function portState(port) {
  if (port.serviceStatus === 'maintenance') return { text: 'Bảo trì', tone: 'down' };
  if (!port.online) return { text: 'Mất kết nối', tone: 'down' };
  if (port.status === 'fault') return { text: 'Lỗi thiết bị', tone: 'down' };
  if (port.status === 'charging') return { text: 'Đang sạc', tone: 'busy' };
  return { text: 'Đang trống', tone: 'free' };
}

const isToday = (iso) => iso && new Date(iso).toDateString() === new Date().toDateString();

// Tính từ danh sách phiên + trạng thái cổng đang có, nên cập nhật theo WebSocket như các bảng bên dưới.
// Doanh thu = tổng cost phiên có chủ đã đóng hôm nay, cùng cách tính totalRevenue của /reports/revenue.
function todayStats(station, sessions) {
  const today = sessions.filter((s) => isToday(s.startedAt));
  return {
    charging: station.ports.filter((p) => p.online && p.status === 'charging').length,
    ports: station.ports.length,
    sessions: today.length,
    energyKwh: today.reduce((sum, s) => sum + Number(s.energyKwh ?? 0), 0),
    revenue: sessions
      .filter((s) => !s.unauthorized && s.cost != null && isToday(s.endedAt))
      .reduce((sum, s) => sum + Number(s.cost), 0),
  };
}

function sessionState(s) {
  if (!s.endedAt) return s.unauthorized ? 'Đang sạc, chưa check-in' : 'Đang sạc';
  if (s.unauthorized) return 'Trái phép, đã kết thúc';
  if (s.paymentStatus === 'unpaid') return 'Chờ thanh toán';
  return 'Đã thanh toán';
}

export default function StationDashboardPage() {
  const [stations, setStations] = useState(null);
  const [stationId, setStationId] = useState('');
  const [bookings, setBookings] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');

  const [checkIn, setCheckIn] = useState({ bookingId: '', code: '' });
  const [pendingAttach, setPendingAttach] = useState(null);
  const [checkInError, setCheckInError] = useState('');
  const [checkInDone, setCheckInDone] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const station = stations?.find((s) => String(s.id) === stationId) ?? null;
  const portLabel = (portId) => {
    const port = station?.ports.find((p) => p.id === portId);
    return port ? `Cổng ${port.portNumber}` : `Cổng #${portId}`;
  };

  const loadStations = useCallback(async () => {
    const list = await api.get('/stations/managed');
    setStations(list);
    setStationId((current) => current || (list[0] ? String(list[0].id) : ''));
  }, []);

  const loadStationData = useCallback(async (id) => {
    const [b, s] = await Promise.all([api.get(`/stations/${id}/bookings`), api.get(`/stations/${id}/sessions`)]);
    setBookings(b);
    setSessions(s);
  }, []);

  useEffect(() => {
    loadStations().catch((err) => setLoadError(err.message));
  }, [loadStations]);

  useEffect(() => {
    if (!stationId) return;
    setLoadError('');
    loadStationData(stationId).catch((err) => setLoadError(err.message));
  }, [stationId, loadStationData]);

  // port:update phát cho mọi trạm, chỉ lấy cổng thuộc trạm đang xem
  useSocketEvent('port:update', (p) => {
    setStations((list) =>
      list?.map((s) => ({
        ...s,
        ports: s.ports.map((port) => (port.id === p.portId ? { ...port, status: p.status, online: p.online } : port)),
      })),
    );
  });

  useSocketEvent('session:update', (session) => {
    if (!station?.ports.some((p) => p.id === session.portId)) return;
    setSessions((list) => {
      const rest = list.filter((s) => s.id !== session.id);
      return [session, ...rest].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
    });
  });

  useSocketEvent('alert', (a) => {
    setAlerts((list) => [{ ...a, at: new Date().toISOString() }, ...list].slice(0, ALERTS_SHOWN));
  });

  async function submitCheckIn(e, attachSessionId) {
    e?.preventDefault();
    setCheckInError('');
    setCheckInDone('');
    setSubmitting(true);
    try {
      const body = { code: checkIn.code.trim() };
      if (attachSessionId) body.attachSessionId = attachSessionId;
      const result = await api.post(`/bookings/${checkIn.bookingId}/check-in`, body);
      setPendingAttach(null);
      setCheckIn({ bookingId: '', code: '' });
      setCheckInDone(
        result.session
          ? `Đã check-in lượt #${result.booking.id} và gắn phiên #${result.session.id}.`
          : `Đã check-in lượt #${result.booking.id}. Tài xế cắm súng sạc là phiên bắt đầu.`,
      );
      // Check-in đã xong; tải lại lỗi thì báo lỗi tải, không báo như check-in thất bại
      loadStationData(stationId).catch((err) => setLoadError(err.message));
    } catch (err) {
      // Cổng đang có phiên chưa gắn ai: hỏi quản lý xác nhận rồi gửi lại kèm attachSessionId
      if (err.code === 'SESSION_ACTION_NOT_ALLOWED' && err.details?.session) {
        setPendingAttach(err.details.session);
      } else {
        setCheckInError(err.message ?? 'Check-in thất bại');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (stations === null && !loadError) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  const waiting = bookings.filter((b) => b.status === 'confirmed');
  const stats = station ? todayStats(station, sessions) : null;

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">{station ? station.name : 'Quản lý trạm'}</h1>
        <p className="app-lead">Check-in tài xế bằng mã, theo dõi cổng và phiên sạc của trạm theo thời gian thực.</p>
        {stations?.length > 1 && (
          <div className="field app-head__picker">
            <label htmlFor="station" className="field__label">
              Trạm
            </label>
            <select
              id="station"
              name="station"
              className="field__input"
              value={stationId}
              onChange={(e) => {
                // Lượt đặt chỗ và phiên chờ gắn là của trạm cũ, không mang sang trạm mới
                setStationId(e.target.value);
                setCheckIn({ bookingId: '', code: '' });
                setPendingAttach(null);
                setCheckInError('');
                setCheckInDone('');
              }}
            >
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </Card>

      {stats && (
        <section className="app-stats" aria-label="Số liệu hôm nay">
          <div className="plate">
            <span className="plate__label">Cổng đang sạc</span>
            <span className="plate__figure">
              {stats.charging}
              <span className="plate__unit">/{stats.ports}</span>
            </span>
          </div>
          <div className="plate">
            <span className="plate__label">Phiên sạc hôm nay</span>
            <span className="plate__figure">{stats.sessions}</span>
          </div>
          <div className="plate">
            <span className="plate__label">Điện đã sạc hôm nay</span>
            <span className="plate__figure">
              {stats.energyKwh.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}
              <span className="plate__unit"> kWh</span>
            </span>
          </div>
          <div className="plate">
            <span className="plate__label">Doanh thu hôm nay</span>
            <span className="plate__figure">{formatVnd(stats.revenue)}</span>
          </div>
        </section>
      )}

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {stations?.length === 0 && (
        <p className="form-note">Bạn chưa được phân công quản lý trạm nào. Liên hệ admin để được phân công.</p>
      )}

      {alerts.length > 0 && (
        <section className="board" aria-label="Cảnh báo" aria-live="polite">
          <div className="board__head">
            <h2 className="board__title">Cảnh báo</h2>
          </div>
          <ul className="app-list">
            {alerts.map((a) => (
              <li key={`${a.at}-${a.type}-${a.portId}`}>
                <span className="app-list__time">{formatTime(a.at)}</span> {a.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {station && (
        <div className="app-split">
          <form onSubmit={submitCheckIn} className="form-panel">
            <h2 className="app-subtitle">Check-in</h2>
            <div className="field">
              <label htmlFor="booking" className="field__label">
                Lượt đặt chỗ
              </label>
              <select
                id="booking"
                name="booking"
                className="field__input"
                required
                value={checkIn.bookingId}
                onChange={(e) => {
                  setPendingAttach(null);
                  setCheckIn({ ...checkIn, bookingId: e.target.value });
                }}
              >
                <option value="">Chọn lượt đã cọc</option>
                {waiting.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatTime(b.startTime)} · {b.driverName} · {portLabel(b.portId)}
                  </option>
                ))}
              </select>
            </div>
            <Input
              id="code"
              label="Mã check-in"
              inputMode="numeric"
              autoComplete="off"
              required
              value={checkIn.code}
              onChange={(e) => setCheckIn({ ...checkIn, code: e.target.value })}
            />
            {checkInError && (
              <p className="form-error" role="alert">
                {checkInError}
              </p>
            )}
            {checkInDone && (
              <p className="form-note" role="status">
                {checkInDone}
              </p>
            )}
            {pendingAttach ? (
              <>
                <p className="form-note" role="alert">
                  {portLabel(pendingAttach.portId)} đang có phiên #{pendingAttach.id} chưa gắn tài xế (bắt đầu{' '}
                  {formatTime(pendingAttach.startedAt)}, {pendingAttach.energyKwh} kWh). Gắn phiên này cho lượt đặt chỗ?
                </p>
                <Button
                  type="button"
                  className="btn--block"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  onClick={() => submitCheckIn(null, pendingAttach.id)}
                >
                  {submitting ? 'Đang check-in…' : `Gắn phiên #${pendingAttach.id} và check-in`}
                </Button>
              </>
            ) : (
              <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
                {submitting ? 'Đang check-in…' : 'Check-in'}
              </Button>
            )}
            {waiting.length === 0 && <p className="form-note">Hôm nay chưa có lượt nào đã cọc đang chờ check-in.</p>}
          </form>

          <section className="board" aria-label="Cổng sạc">
            <div className="board__head">
              <h2 className="board__title">Cổng sạc</h2>
              <span className="board__live">Cập nhật trực tiếp</span>
            </div>
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Cổng</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {station.ports.map((port) => {
                  const state = portState(port);
                  return (
                    <tr key={port.id} className={state.tone === 'down' ? 'board__row--down' : undefined}>
                      <td className="board__port">Cổng {port.portNumber}</td>
                      <td className={`state state--${state.tone}`}>{state.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {station && (
        <section className="board" aria-label="Lịch đặt chỗ hôm nay">
          <div className="board__head">
            <h2 className="board__title">Lịch đặt chỗ hôm nay</h2>
          </div>
          {bookings.length === 0 ? (
            <p className="board__note">Hôm nay chưa có lượt đặt chỗ nào.</p>
          ) : (
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Giờ</th>
                  <th scope="col">Tài xế</th>
                  <th scope="col">Cổng</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td>
                      {formatTime(b.startTime)}–{formatTime(b.endTime)}
                    </td>
                    <td>{b.driverName}</td>
                    <td>{portLabel(b.portId)}</td>
                    <td>{bookingLabel[b.status] ?? b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {station && (
        <section className="board" aria-label="Phiên sạc">
          <div className="board__head">
            <h2 className="board__title">Phiên sạc</h2>
            <span className="board__live">Cập nhật trực tiếp</span>
          </div>
          {sessions.length === 0 ? (
            <p className="board__note">Trạm chưa có phiên sạc nào.</p>
          ) : (
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Phiên</th>
                  <th scope="col">Cổng</th>
                  <th scope="col">Bắt đầu</th>
                  <th scope="col" className="num">
                    Điện năng
                  </th>
                  <th scope="col" className="num">
                    Tiền
                  </th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {sessions.slice(0, SESSIONS_SHOWN).map((s) => (
                  <tr key={s.id} className={s.unauthorized ? 'board__row--down' : undefined}>
                    <td className="board__port">#{s.id}</td>
                    <td>{portLabel(s.portId)}</td>
                    <td>{formatTime(s.startedAt)}</td>
                    <td className="num">{Number(s.energyKwh).toLocaleString('vi-VN')} kWh</td>
                    <td className="num">{s.endedAt ? formatVnd(s.cost ?? 0) : '—'}</td>
                    <td>{sessionState(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
