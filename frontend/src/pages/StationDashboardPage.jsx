import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import { END_REASON_LABEL, getStationSessions, laterSession, stopSession } from '../api/charging';
import { useAuth } from '../context/AuthContext';
import { portState } from '../utils/portState';
import PageErrorBoundary from '../components/PageErrorBoundary';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import '../styles/ops.css';

const SESSIONS_SHOWN = 10;
const ALERTS_SHOWN = 5;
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

function portMetaText(port) {
  if (port.serviceStatus === 'maintenance') return 'Bảo trì';
  if (!port.online) return 'Mất kết nối';
  if (port.status === 'fault') return 'Lỗi thiết bị';
  if (port.status === 'charging') return 'Đang sạc';
  if (port.status === 'plugged') return 'Đã cắm súng';
  if (port.status === 'finished') return 'Chờ rút súng';
  return 'Sẵn sàng';
}

// Ngày theo giờ Việt Nam (YYYY-MM-DD) dù máy đặt múi giờ khác, giống cách /reports cắt ngày
const vnDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const isToday = (iso) => !!iso && vnDay.format(new Date(iso)) === vnDay.format(new Date());

// Tính từ danh sách phiên + trạng thái cổng đang có, nên cập nhật theo WebSocket như các bảng bên dưới.
// Số phiên, kWh, doanh thu cùng một tập với /reports/revenue: phiên closed có startedAt hôm nay.
function todayStats(station, sessions) {
  const today = sessions.filter((s) => s.state === 'closed' && isToday(s.startedAt));
  return {
    charging: station.ports.filter((p) => p.online && p.status === 'charging').length,
    ports: station.ports.length,
    sessions: today.length,
    energyKwh: today.reduce((sum, s) => sum + Number(s.energyKwh ?? 0), 0),
    revenue: today.reduce((sum, s) => sum + Number(s.cost ?? 0), 0),
  };
}

const SESSION_STATE = {
  starting: { text: 'Đang khởi động', tone: 'busy' },
  charging: { text: 'Đang sạc', tone: 'busy' },
  finished: { text: 'Chờ rút súng', tone: 'warn' },
  closed: { text: 'Đã xong', tone: 'free' },
  cancelled: { text: 'Không bắt đầu được', tone: 'neutral' },
};

// Câu hiện cho loại cảnh báo trang tự đặt; loại khác dùng message backend gửi
const ALERT_TEXT = {
  unexpected_charging: 'Cổng báo đang sạc mà không có phiên hợp lệ, đã gửi lệnh dừng',
};

const formatPrice = (n) => (n == null ? '—' : `${formatVnd(n)}/kWh`);

function StationDashboardPageContent() {
  const { user } = useAuth();
  const [stations, setStations] = useState(null);
  const [stationId, setStationId] = useState('');
  const [sessions, setSessions] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');

  const [incidents, setIncidents] = useState([]);
  const [incidentView, setIncidentView] = useState('open');
  const [resolving, setResolving] = useState(null); // { id, note }
  const [portBusy, setPortBusy] = useState(null);
  const [affected, setAffected] = useState(null); // { portId, bookings }
  const [closing, setClosing] = useState(null); // { session, energyKwh, note }
  const [submitting, setSubmitting] = useState(false);
  const [stoppingId, setStoppingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionDone, setActionDone] = useState('');

  const station = stations?.find((s) => String(s.id) === stationId) ?? null;
  const loadStations = useCallback(async () => {
    const list = await api.get('/stations/managed');
    setStations(list);
    setStationId((current) => current || (list[0] ? String(list[0].id) : ''));
  }, []);

  const loadStationData = useCallback(async (id) => {
    setSessions(await getStationSessions(id));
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
    const text = ALERT_TEXT[a.type] ?? a.message;
    const message = from?.id === station?.id ? text : `${from?.name ?? a.stationId}: ${text}`;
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
    if (toMaintenance && !window.confirm(`Bật bảo trì Cổng ${port.portNumber}? Tài xế sẽ không sạc được ở cổng này.`)) return;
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
      const { minEnergyKwh, maxEnergyKwh } = err.details ?? {};
      setActionError(minEnergyKwh != null && maxEnergyKwh != null ? `${err.message} (${minEnergyKwh}–${maxEnergyKwh} kWh)` : err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function stop(s) {
    if (!window.confirm(`Dừng phiên #${s.id}? Tài xế chỉ trả phần điện đã sạc.`)) return;
    startAction();
    setStoppingId(s.id);
    try {
      const updated = await stopSession(s.id);
      setSessions((list) => list.map((x) => (x.id === updated.id ? laterSession(x, updated) : x)));
    } catch (err) {
      if (err.code === 'SESSION_ACTION_NOT_ALLOWED') loadStationData(stationId).catch((e) => setLoadError(e.message));
      else setActionError(err.message);
    } finally {
      setStoppingId(null);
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

  if (stations === null && !loadError) {
    return (
      <div className="ops-page">
        <p className="ops-loading" role="status">
          Đang tải…
        </p>
      </div>
    );
  }

  const stats = station ? todayStats(station, sessions) : null;
  const stationIncidents = incidents.filter((i) => i.stationId === station?.id);
  const portOf = (portId) => station?.ports.find((p) => p.id === portId);
  // force-close chỉ admin gọi được, khi phiên đang sạc và (cổng offline hoặc phiên needsReview)
  const canForceClose = (s) =>
    user?.role === 'admin' && s.state === 'charging' && (s.needsReview || portOf(s.portId)?.online === false);
  const canStop = (s) => (s.state === 'starting' || s.state === 'charging') && !s.stopRequestedAt;

  return (
    <div className="ops-page">
      <header className="ops-head">
        <div className="ops-head__row">
          <div>
            <h1 className="ops-title">{station ? station.name : 'Quản lý trạm'}</h1>
            <p className="ops-lead">
              Theo dõi cổng, phiên sạc và sự cố của trạm theo thời gian thực.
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
                  // Form đang mở là của trạm cũ, không mang sang trạm mới
                  setStationId(e.target.value);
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
                  const activeSession = sessions.find((s) => (s.state === 'starting' || s.state === 'charging') && s.portId === port.id);
                  return (
                    <article key={port.id} className={`ops-port ops-port--${state.tone}`}>
                      <div className="ops-port__top">
                        <span className="ops-port__name">{port.code ?? `Cổng ${port.portNumber}`}</span>
                        <span className={`ops-chip ops-chip--${state.tone}`}>
                          <span
                            className={`ops-dot${state.tone === 'busy' ? ' ops-dot--pulse keep-motion' : ''}`}
                            aria-hidden="true"
                          />
                          {state.text}
                        </span>
                      </div>
                      <p className="ops-port__meta">
                        {port.maxPowerKw ?? '—'} kW · {formatPrice(port.pricePerKwh)}
                      </p>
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
            {/* Luồng đặt chỗ cũ: mốc B xoá cùng route /bookings */}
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
                    <th scope="col">Mã phiên</th>
                    <th scope="col">Tài xế</th>
                    <th scope="col">Cổng</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col" className="num">
                      Điện năng
                    </th>
                    <th scope="col" className="num">
                      Tiền
                    </th>
                    <th scope="col">Lý do</th>
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.slice(0, SESSIONS_SHOWN).map((s) => {
                    const st = SESSION_STATE[s.state] ?? { text: s.state ?? '—', tone: 'neutral' };
                    const money = s.cost ?? s.energyCost;
                    return (
                      <tr key={s.id} className={s.needsReview ? 'ops-row--down' : undefined}>
                        <td>#{s.id}</td>
                        <td>{s.userId == null ? '—' : `#${s.userId}`}</td>
                        <td>{s.portCode ?? '—'}</td>
                        <td>
                          <span className={`ops-chip ops-chip--${st.tone}`}>{st.text}</span>
                          {s.needsReview && <p className="form-note">Cần kiểm tra</p>}
                        </td>
                        <td className="num">{Number(s.energyKwh ?? 0).toLocaleString('vi-VN')} kWh</td>
                        <td className="num">{money == null ? '—' : formatVnd(money)}</td>
                        <td>{END_REASON_LABEL[s.endReason] ?? '—'}</td>
                        <td className="num">
                          <div className="ops-actions">
                            {canStop(s) && (
                              <Button
                                variant="secondary"
                                className="btn--sm"
                                disabled={stoppingId === s.id}
                                aria-busy={stoppingId === s.id || undefined}
                                onClick={() => stop(s)}
                              >
                                Dừng phiên
                              </Button>
                            )}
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
                          </div>
                        </td>
                      </tr>
                    );
                  })}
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
