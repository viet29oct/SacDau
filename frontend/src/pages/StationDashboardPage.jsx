import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import PageErrorBoundary from '../components/PageErrorBoundary';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import '../styles/ops.css';

const SESSIONS_SHOWN = 10;
const ALERTS_SHOWN = 5;
const BOOKINGS_REFRESH_MS = 10000;
const MAX_PORT_POWER_KW = 22; // contracts.md mục 4, giới hạn kWh khi đóng tay

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
const formatTime = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const formatDateTime = (iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

const INCIDENT_LABEL = {
  fault: 'Lỗi thiết bị',
  offline: 'Mất kết nối',
  overheat: 'Quá nhiệt',
  high_humidity: 'Độ ẩm cao',
  power_unstable: 'Công suất dao động',
};

function incidentState(i) {
  if (i.resolvedAt) return { text: 'Đã đóng', tone: 'neutral' };
  if (i.recoveredAt) return { text: 'Đã phục hồi, chờ đóng', tone: 'warn' };
  return { text: 'Đang xảy ra', tone: 'down' };
}

const bookingLabel = {
  pending: 'Chờ cọc',
  confirmed: 'Đã cọc',
  checked_in: 'Đã check-in',
  completed: 'Đã hoàn thành',
  cancelled: 'Đã huỷ',
  no_show: 'Không đến',
};

const bookingTone = {
  pending: 'warn',
  confirmed: 'free',
  checked_in: 'busy',
  completed: 'neutral',
  cancelled: 'down',
  no_show: 'down',
};

function portState(port) {
  if (port.serviceStatus === 'maintenance') return { text: 'Bảo trì', tone: 'down' };
  if (!port.online) return { text: 'Mất kết nối', tone: 'down' };
  if (port.status === 'fault') return { text: 'Lỗi thiết bị', tone: 'down' };
  if (port.status === 'charging') return { text: 'Đang sạc', tone: 'busy' };
  return { text: 'Đang trống', tone: 'free' };
}

function portMetaText(port) {
  if (port.serviceStatus === 'maintenance') return 'Bảo trì';
  if (!port.online) return 'Mất kết nối';
  if (port.status === 'fault') return 'Lỗi thiết bị';
  if (port.status === 'charging') return 'Đang sạc';
  return 'Sẵn sàng';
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

function sessionTone(s) {
  if (!s.endedAt) return s.unauthorized ? 'down' : 'busy';
  if (s.unauthorized) return 'down';
  if (s.paymentStatus === 'unpaid') return 'warn';
  return 'free';
}

function StationDashboardPageContent() {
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

  const [incidents, setIncidents] = useState([]);
  const [incidentView, setIncidentView] = useState('open');
  const [resolving, setResolving] = useState(null); // { id, note }
  const [portBusy, setPortBusy] = useState(null);
  const [affected, setAffected] = useState(null); // { portId, bookings }
  const [closing, setClosing] = useState(null); // { session, energyKwh, note }
  const [actionError, setActionError] = useState('');
  const [actionDone, setActionDone] = useState('');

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

  const loadIncidents = useCallback(async (view) => {
    setIncidents(await api.get(`/incidents?status=${view}`));
  }, []);

  useEffect(() => {
    loadIncidents(incidentView).catch((err) => setLoadError(err.message));
  }, [incidentView, loadIncidents]);

  useEffect(() => {
    loadStations().catch((err) => setLoadError(err.message));
  }, [loadStations]);

  useEffect(() => {
    if (!stationId) return;
    setLoadError('');
    loadStationData(stationId).catch((err) => setLoadError(err.message));
  }, [stationId, loadStationData]);

  // Trả cọc xong không có sự kiện WebSocket nào báo về trang này, nên tải lại định kỳ để lượt vừa cọc
  // hiện ngay trong ô check-in mà không phải F5. Tab ẩn thì không gọi.
  useEffect(() => {
    if (!stationId) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadStationData(stationId).catch(() => {});
    }, BOOKINGS_REFRESH_MS);
    return () => clearInterval(timer);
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

  // Admin và người quản lý nhiều trạm nhận cảnh báo của mọi trạm, còn message chỉ ghi "Cổng N",
  // nên cảnh báo của trạm khác trạm đang xem phải kèm tên trạm. portId trong alert là id cổng.
  useSocketEvent('alert', (a) => {
    const from = stations?.find((s) => s.ports.some((p) => p.id === a.portId));
    const message = from?.id === station?.id ? a.message : `${from?.name ?? a.stationId}: ${a.message}`;
    setAlerts((list) => [{ ...a, message, at: new Date().toISOString() }, ...list].slice(0, ALERTS_SHOWN));
    // Cảnh báo cổng thường đi kèm sự cố mới mở hoặc mở lại -> tải lại bảng sự cố
    if (a.type?.startsWith('port_')) loadIncidents(incidentView).catch(() => {});
  });

  function startAction() {
    setActionError('');
    setActionDone('');
  }

  async function toggleMaintenance(port) {
    const toMaintenance = port.serviceStatus !== 'maintenance';
    if (toMaintenance && !window.confirm(`Bật bảo trì Cổng ${port.portNumber}? Tài xế sẽ không đặt được cổng này.`)) return;
    startAction();
    setPortBusy(port.id);
    try {
      const result = await api.patch(`/ports/${port.id}/service`, {
        serviceStatus: toMaintenance ? 'maintenance' : 'in_service',
      });
      setStations((list) =>
        list.map((s) => ({ ...s, ports: s.ports.map((p) => (p.id === port.id ? { ...p, ...result.port } : p)) })),
      );
      setAffected(result.affectedBookings.length ? { portId: port.id, bookings: result.affectedBookings } : null);
      setActionDone(
        toMaintenance
          ? `Cổng ${port.portNumber} đang bảo trì.${result.affectedBookings.length ? ` Có ${result.affectedBookings.length} lượt đặt bị ảnh hưởng bên dưới.` : ''}`
          : `Cổng ${port.portNumber} hoạt động lại.`,
      );
    } catch (err) {
      setActionError(err.message);
    } finally {
      setPortBusy(null);
    }
  }

  async function cancelAffected(booking) {
    if (!window.confirm(`Huỷ lượt đặt #${booking.id}? Cọc của tài xế sẽ vào danh sách cần hoàn.`)) return;
    startAction();
    try {
      await api.patch(`/bookings/${booking.id}/cancel`, { reason: 'Cổng bảo trì' });
      setAffected((a) => {
        const rest = a.bookings.filter((b) => b.id !== booking.id);
        return rest.length ? { ...a, bookings: rest } : null;
      });
      setActionDone(`Đã huỷ lượt #${booking.id}, cọc chuyển sang danh sách cần hoàn.`);
      loadStationData(stationId).catch((err) => setLoadError(err.message));
    } catch (err) {
      setActionError(err.message);
    }
  }

  async function submitForceClose(e) {
    e.preventDefault();
    startAction();
    setSubmitting(true);
    try {
      const closed = await api.post(`/sessions/${closing.session.id}/force-close`, {
        energyKwh: Number(closing.energyKwh),
        note: closing.note.trim(),
      });
      setSessions((list) => list.map((s) => (s.id === closed.id ? closed : s)));
      setClosing(null);
      setActionDone(`Đã đóng phiên #${closed.id}: ${closed.energyKwh} kWh, ${formatVnd(closed.cost ?? 0)}.`);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitResolve(e) {
    e.preventDefault();
    startAction();
    setSubmitting(true);
    try {
      await api.patch(`/incidents/${resolving.id}/resolve`, { note: resolving.note.trim() });
      setActionDone(`Đã đóng sự cố #${resolving.id}.`);
      setResolving(null);
      await loadIncidents(incidentView);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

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
          : `Đã check-in lượt #${result.booking.id}. Tài xế cắm sạc là phiên bắt đầu.`,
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
      <div className="ops-page">
        <p className="ops-loading" role="status">
          Đang tải…
        </p>
      </div>
    );
  }

  const waiting = bookings.filter((b) => b.status === 'confirmed');
  const stats = station ? todayStats(station, sessions) : null;
  const stationIncidents = incidents.filter((i) => i.stationId === station?.id);
  const portOf = (portId) => station?.ports.find((p) => p.id === portId);
  // force-close chỉ khi phiên đang mở và (cổng offline hoặc phiên needsReview) — contracts.md mục 4
  const canForceClose = (s) => !s.endedAt && (s.needsReview || portOf(s.portId)?.online === false);

  return (
    <div className="ops-page">
      <header className="ops-head">
        <div className="ops-head__row">
          <div>
            <h1 className="ops-title">{station ? station.name : 'Quản lý trạm'}</h1>
            <p className="ops-lead">
              Check-in tài xế bằng mã, theo dõi cổng, phiên sạc và sự cố của trạm theo thời gian thực.
            </p>
          </div>
          {stations?.length > 1 && (
            <div className="field">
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
                  setAffected(null);
                  setClosing(null);
                  setResolving(null);
                  startAction();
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
        </div>
      </header>

      {stats && (
        <section className="ops-kpis ops-kpis--4" aria-label="Số liệu hôm nay">
          <div className="ops-kpi ops-kpi--forest">
            <span className="ops-kpi__label">Cổng đang sạc</span>
            <span className="ops-kpi__value">
              {stats.charging}
              <span className="ops-kpi__unit">/{stats.ports}</span>
            </span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Phiên sạc hôm nay</span>
            <span className="ops-kpi__value">{stats.sessions}</span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Điện đã sạc hôm nay</span>
            <span className="ops-kpi__value">
              {stats.energyKwh.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}
              <span className="ops-kpi__unit"> kWh</span>
            </span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Doanh thu hôm nay</span>
            <span className="ops-kpi__value">{formatVnd(stats.revenue)}</span>
          </div>
        </section>
      )}

      {loadError && (
        <p className="ops-banner ops-banner--err" role="alert">
          {loadError}
        </p>
      )}

      {stations?.length === 0 && (
        <p className="ops-card ops-card--pad ops-empty">
          Bạn chưa được phân công quản lý trạm nào. Liên hệ admin để được phân công.
        </p>
      )}

      {alerts.length > 0 && (
        <section className="ops-card ops-alert-card" aria-label="Cảnh báo" aria-live="polite">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Cảnh báo</h2>
            <span className="ops-chip ops-chip--warn">
              <span className="ops-dot ops-dot--pulse keep-motion" aria-hidden="true" />
              Trực tiếp
            </span>
          </div>
          <ul className="ops-bookings-list">
            {alerts.map((a) => (
              <li key={`${a.at}-${a.type}-${a.portId}`} className="ops-booking-item">
                <div className="ops-booking-item__main">
                  <span className="ops-time-pill">{formatTime(a.at)}</span>
                  <span>{a.message}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {actionError && (
        <p className="ops-banner ops-banner--err" role="alert">
          {actionError}
        </p>
      )}
      {actionDone && (
        <p className="ops-banner ops-banner--ok" role="status">
          {actionDone}
        </p>
      )}

      {station && (
        <div className="ops-station-stage">
          <section className="ops-card" aria-label="Cổng sạc">
            <div className="ops-card__head">
              <h2 className="ops-card__title">Cổng sạc</h2>
              <span className="ops-chip ops-chip--free">
                <span className="ops-dot ops-dot--pulse keep-motion" aria-hidden="true" />
                Cập nhật trực tiếp
              </span>
            </div>
            <div className="ops-card__body">
              <div className="ops-ports-grid">
                {station.ports.map((port) => {
                  const state = portState(port);
                  const inMaintenance = port.serviceStatus === 'maintenance';
                  const activeSession = sessions.find((s) => !s.endedAt && s.portId === port.id);
                  return (
                    <article key={port.id} className={`ops-port ops-port--${state.tone}`}>
                      <div className="ops-port__top">
                        <span className="ops-port__name">Cổng {port.portNumber}</span>
                        <span className={`ops-chip ops-chip--${state.tone}`}>
                          <span
                            className={`ops-dot${state.tone === 'busy' ? ' ops-dot--pulse keep-motion' : ''}`}
                            aria-hidden="true"
                          />
                          {state.text}
                        </span>
                      </div>
                      {activeSession ? (
                        <>
                          <div className="ops-port__metric">
                            {Number(activeSession.energyKwh ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}{' '}
                            <span className="ops-kpi__unit">kWh</span>
                          </div>
                          <p className="ops-port__meta">
                            Phiên #{activeSession.id} · từ {formatTime(activeSession.startedAt)}
                          </p>
                        </>
                      ) : (
                        <p className="ops-port__meta">{portMetaText(port)}</p>
                      )}
                      <div className="ops-port__foot">
                        <Button
                          variant="secondary"
                          className="btn--sm"
                          disabled={portBusy === port.id}
                          aria-busy={portBusy === port.id || undefined}
                          onClick={() => toggleMaintenance(port)}
                        >
                          {inMaintenance ? 'Tắt bảo trì' : 'Bật bảo trì'}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
            {affected && (
              <div className="ops-card__foot">
                <p className="ops-banner ops-banner--warn">
                  Lượt đặt sắp tới trên Cổng {portOf(affected.portId)?.portNumber}: huỷ để hoàn cọc, hoặc đổi cổng khi
                  check-in.
                </p>
                <ul className="ops-bookings-list">
                  {affected.bookings.map((b) => (
                    <li key={b.id} className="ops-booking-item">
                      <div className="ops-booking-item__main">
                        <span className="ops-time-pill">{formatDateTime(b.startTime)}</span>
                        <span>
                          lượt #{b.id} · {b.driverName ?? 'Tài xế'}
                        </span>
                      </div>
                      <Button variant="secondary" className="btn--sm" onClick={() => cancelAffected(b)}>
                        Huỷ, hoàn cọc
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <form onSubmit={submitCheckIn} className="ops-checkin">
            <div className="ops-port__top">
              <h2 className="ops-card__title">Check-in</h2>
              {waiting.length > 0 && <span className="ops-chip ops-chip--free">{waiting.length} lượt chờ</span>}
            </div>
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
            <div className="ops-checkin__code">
              <Input
                id="code"
                label="Mã check-in"
                inputMode="numeric"
                autoComplete="off"
                required
                value={checkIn.code}
                onChange={(e) => setCheckIn({ ...checkIn, code: e.target.value })}
              />
            </div>
            {checkInError && (
              <p className="ops-banner ops-banner--err" role="alert">
                {checkInError}
              </p>
            )}
            {checkInDone && (
              <p className="ops-banner ops-banner--ok" role="status">
                {checkInDone}
              </p>
            )}
            {pendingAttach ? (
              <>
                <p className="ops-banner ops-banner--warn" role="alert">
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
            {waiting.length === 0 && (
              <p className="form-note">Hôm nay chưa có lượt nào đã cọc đang chờ check-in.</p>
            )}
          </form>
        </div>
      )}

      {station && (
        <section className="ops-card" aria-label="Lịch đặt chỗ hôm nay">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Lịch đặt chỗ hôm nay</h2>
            <span className="ops-chip ops-chip--neutral">{bookings.length} lượt</span>
          </div>
          {bookings.length === 0 ? (
            <p className="ops-empty">Hôm nay chưa có lượt đặt chỗ nào.</p>
          ) : (
            <ul className="ops-bookings-list">
              {bookings.map((b) => (
                <li key={b.id} className="ops-booking-item">
                  <div className="ops-booking-item__main">
                    <span className="ops-time-pill">
                      {formatTime(b.startTime)}–{formatTime(b.endTime)}
                    </span>
                    <strong>{b.driverName}</strong>
                    <span className="ops-chip ops-chip--neutral">{portLabel(b.portId)}</span>
                  </div>
                  <span className={`ops-chip ops-chip--${bookingTone[b.status] ?? 'neutral'}`}>
                    {bookingLabel[b.status] ?? b.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {station && (
        <section className="ops-card" aria-label="Phiên sạc">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Phiên sạc</h2>
            <span className="ops-chip ops-chip--free">
              <span className="ops-dot ops-dot--pulse keep-motion" aria-hidden="true" />
              Cập nhật trực tiếp
            </span>
          </div>
          {sessions.length === 0 ? (
            <p className="ops-empty">Trạm chưa có phiên sạc nào.</p>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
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
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.slice(0, SESSIONS_SHOWN).map((s) => (
                    <tr key={s.id} className={s.unauthorized ? 'ops-row--down' : undefined}>
                      <td>#{s.id}</td>
                      <td>{portLabel(s.portId)}</td>
                      <td>{formatTime(s.startedAt)}</td>
                      <td className="num">{Number(s.energyKwh).toLocaleString('vi-VN')} kWh</td>
                      <td className="num">{s.endedAt ? formatVnd(s.cost ?? 0) : '—'}</td>
                      <td>
                        <span className={`ops-chip ops-chip--${sessionTone(s)}`}>{sessionState(s)}</span>
                        {s.needsReview && <p className="form-note">Cần kiểm tra số điện</p>}
                      </td>
                      <td className="num">
                        {canForceClose(s) && (
                          <Button
                            variant="secondary"
                            className="btn--sm"
                            onClick={() => {
                              startAction();
                              setClosing({ session: s, energyKwh: String(s.energyKwh), note: '' });
                            }}
                          >
                            Đóng tay
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {closing && (
            <form onSubmit={submitForceClose} className="ops-inline-form">
              <h3 className="ops-card__title">Đóng tay phiên #{closing.session.id}</h3>
              <p className="form-note">
                Nhập số điện đọc trên công tơ của cổng. Hệ thống chỉ nhận từ {closing.session.energyKwh} kWh (số đo
                cuối) tới số đo cuối cộng {MAX_PORT_POWER_KW} kW × thời gian mất tín hiệu. Thao tác được ghi audit.
              </p>
              <Input
                id="force-energy"
                label="Điện năng cuối (kWh)"
                type="number"
                step="0.01"
                min={closing.session.energyKwh}
                required
                value={closing.energyKwh}
                onChange={(e) => setClosing({ ...closing, energyKwh: e.target.value })}
              />
              <Input
                id="force-note"
                label="Ghi chú"
                required
                maxLength={500}
                placeholder="Vd: thiết bị mất kết nối, đọc công tơ tại trạm"
                value={closing.note}
                onChange={(e) => setClosing({ ...closing, note: e.target.value })}
              />
              <div className="ops-actions ops-actions--start">
                <Button variant="secondary" onClick={() => setClosing(null)}>
                  Thôi
                </Button>
                <Button type="submit" disabled={submitting} aria-busy={submitting || undefined}>
                  {submitting ? 'Đang đóng…' : 'Đóng phiên'}
                </Button>
              </div>
            </form>
          )}
        </section>
      )}

      {station && (
        <section className="ops-card" aria-label="Sự cố">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Sự cố</h2>
            <div className="ops-tabs">
              <button
                type="button"
                className="ops-tab"
                aria-pressed={incidentView === 'open'}
                onClick={() => setIncidentView('open')}
              >
                Chưa đóng
              </button>
              <button
                type="button"
                className="ops-tab"
                aria-pressed={incidentView === 'resolved'}
                onClick={() => setIncidentView('resolved')}
              >
                Đã đóng
              </button>
            </div>
          </div>
          {stationIncidents.length === 0 ? (
            <p className="ops-empty">
              {incidentView === 'open' ? 'Trạm không có sự cố nào chưa đóng.' : 'Chưa có sự cố nào đã đóng.'}
            </p>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Sự cố</th>
                    <th scope="col">Cổng</th>
                    <th scope="col">Mở lúc</th>
                    <th scope="col">Chi tiết</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {stationIncidents.map((i) => {
                    const state = incidentState(i);
                    return (
                      <tr key={i.id} className={state.tone === 'down' ? 'ops-row--down' : undefined}>
                        <td>{INCIDENT_LABEL[i.type] ?? i.type}</td>
                        <td>Cổng {i.portNumber}</td>
                        <td>{formatDateTime(i.openedAt)}</td>
                        <td>
                          {i.detail ?? '—'}
                          {i.note && <p className="form-note">Ghi chú: {i.note}</p>}
                        </td>
                        <td>
                          <span className={`ops-chip ops-chip--${state.tone}`}>{state.text}</span>
                        </td>
                        <td className="num">
                          {!i.resolvedAt && (
                            <Button
                              variant="secondary"
                              className="btn--sm"
                              onClick={() => {
                                startAction();
                                setResolving({ id: i.id, note: '' });
                              }}
                            >
                              Đóng sự cố
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {resolving && (
            <form onSubmit={submitResolve} className="ops-inline-form">
              <h3 className="ops-card__title">Đóng sự cố #{resolving.id}</h3>
              <Input
                id="resolve-note"
                label="Đã xử lý thế nào"
                required
                maxLength={1000}
                placeholder="Vd: đã kiểm tra quạt tản nhiệt, nhiệt độ về bình thường"
                value={resolving.note}
                onChange={(e) => setResolving({ ...resolving, note: e.target.value })}
              />
              <div className="ops-actions ops-actions--start">
                <Button variant="secondary" onClick={() => setResolving(null)}>
                  Thôi
                </Button>
                <Button type="submit" disabled={submitting} aria-busy={submitting || undefined}>
                  {submitting ? 'Đang đóng…' : 'Đóng sự cố'}
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}

export default function StationDashboardPage() {
  return (
    <PageErrorBoundary title="Quản lý trạm">
      <StationDashboardPageContent />
    </PageErrorBoundary>
  );
}
