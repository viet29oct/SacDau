import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useSocketEvent, useSocketResync, useSocketStatus } from '../api/socket';
import { CANCEL_REASONS, END_REASON_LABEL, OPEN_STATES, getRevenueReport, getStationSessions, laterSession, nextPriceChange, stopSession } from '../api/charging';
import { useAuth } from '../context/AuthContext';
import { isReserved, portState } from '../utils/portState';
import PageErrorBoundary from '../components/PageErrorBoundary';
import StationPicker from '../components/stations/StationPicker';
import Button from '../components/ui/Button';
import FilterBar from '../components/ui/FilterBar';
import FoldButton from '../components/ui/FoldButton';
import Input from '../components/ui/Input';
import ShowMore from '../components/ui/ShowMore';
import { NO_FILTER, matchesFilter } from '../utils/sessionFilter';
import { plain } from '../utils/text';
import '../styles/ops.css';

const SESSIONS_SHOWN = 10;
const ALERTS_SHOWN = 5;

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
const formatKwh = (n) => `${Number(n ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} kWh`;
// Giờ Việt Nam dù máy đặt múi giờ khác
const VN_TZ = 'Asia/Ho_Chi_Minh';
const formatTime = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { timeZone: VN_TZ, hour: '2-digit', minute: '2-digit' });
const formatDateTime = (iso) => new Date(iso).toLocaleString('vi-VN', { timeZone: VN_TZ, dateStyle: 'short', timeStyle: 'short' });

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
  if (port.status === 'finished') return 'Chờ rút súng';
  if (isReserved(port)) return `Đang giữ chỗ đến ${formatTime(port.reservedUntil)}`;
  if (port.status === 'plugged') return 'Đã cắm súng';
  return 'Sẵn sàng';
}

// Ngày theo giờ Việt Nam (YYYY-MM-DD) dù máy đặt múi giờ khác, giống cách /reports cắt ngày
const vnDay = new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ });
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
  cancelled: { text: 'Không bắt đầu được', tone: 'off' },
};

// Nhãn dùng chung viết cho tài xế ("Bạn dừng"), ở đây người đọc là nhân viên
const STAFF_REASON_LABEL = { ...END_REASON_LABEL, user_stop: 'Khách dừng' };
// Dừng bình thường (đủ mức, rút súng, đầy pin...) thì không ghi gì ở dòng, chỉ nêu lý do bất thường
const PROBLEM_REASONS = [...CANCEL_REASONS, 'offline_timeout', 'over_temp', 'device_fault', 'device_restart', 'lost_signal', 'manual_close'];
const problemText = (s) => (PROBLEM_REASONS.includes(s.endReason) ? STAFF_REASON_LABEL[s.endReason] : null);
const RESULT_FIELD = {
  name: 'result',
  label: 'Trạng thái',
  options: [
    { value: 'closed', label: SESSION_STATE.closed.text, test: (s) => s.state === 'closed' },
    { value: 'problem', label: 'Dừng bất thường', test: (s) => s.state === 'closed' && problemText(s) !== null },
    { value: 'cancelled', label: SESSION_STATE.cancelled.text, test: (s) => s.state === 'cancelled' },
  ],
};
const searchText = (s) =>
  plain([s.portCode, `#${s.id}`, s.userId != null && `tài xế #${s.userId}`, STAFF_REASON_LABEL[s.endReason]].filter(Boolean).join(' '));
const driverText = (s) => (s.userId == null ? 'không rõ tài xế' : `tài xế #${s.userId}`);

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
  const [sessionsOf, setSessionsOf] = useState(null); // id trạm mà sessions đang giữ
  const [share, setShare] = useState(null); // { of: id trạm, value }, tiền đối tác nhận hôm nay
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [loadedAt, setLoadedAt] = useState(null);
  const isLive = useSocketStatus() === 'open';
  const [droppedAt, setDroppedAt] = useState(null);

  const [incidents, setIncidents] = useState([]);
  const [incidentError, setIncidentError] = useState(''); // tách khỏi loadError vì đổi trạm sẽ xoá loadError
  const [incidentView, setIncidentView] = useState('open');
  const [resolving, setResolving] = useState(null); // { id, note, error }
  const [portBusy, setPortBusy] = useState(null);
  const [closing, setClosing] = useState(null); // { session, inReview, energyKwh, note, error }
  const [submitting, setSubmitting] = useState(false);
  const [stoppingId, setStoppingId] = useState(null);
  const [openSessionId, setOpenSessionId] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(NO_FILTER);
  const [pastLimit, setPastLimit] = useState(SESSIONS_SHOWN);
  const [actionError, setActionError] = useState('');
  const [actionDone, setActionDone] = useState('');
  const [actionInReview, setActionInReview] = useState(false);
  // Nút đã mở từng form, bấm "Thôi" thì trả focus về đó. Hai form mở cùng lúc được nên mỗi form nhớ nút riêng
  const closeOpenerRef = useRef(null);
  const resolveOpenerRef = useRef(null);
  const stationIdRef = useRef(''); // trạm đang chọn, để phản hồi về muộn biết mình còn đúng trạm không

  const station = stations?.find((s) => String(s.id) === stationId) ?? null;
  const sessionsReady = sessionsOf === stationId;
  const isPartner = user?.role === 'owner';
  // Đổi khi có phiên hôm nay vừa đóng: lúc đó phần đối tác nhận mới đổi theo
  const closedKey = sessions.filter((s) => s.state === 'closed' && isToday(s.startedAt)).map((s) => `${s.id}:${s.cost}`).join();
  const loadStations = useCallback(async () => {
    const list = await api.get('/stations/managed');
    setStations(list);
    setLoadedAt(Date.now());
    setStationId((current) => current || (list[0] ? String(list[0].id) : ''));
  }, []);

  const loadStationData = useCallback(async (id) => {
    try {
      const list = await getStationSessions(id);
      if (stationIdRef.current !== id) return;
      setSessions(list);
      setSessionsOf(id);
    } catch (err) {
      if (stationIdRef.current === id) throw err;
    }
  }, []);

  const loadIncidents = useCallback(async (view) => {
    setIncidents(await api.get(`/incidents?status=${view}`));
    setIncidentError('');
  }, []);

  useEffect(() => {
    loadIncidents(incidentView).catch((err) => setIncidentError(err.message));
  }, [incidentView, loadIncidents]);

  useEffect(() => {
    loadStations().catch((err) => setLoadError(err.message));
  }, [loadStations]);

  useEffect(() => {
    stationIdRef.current = stationId;
    if (!stationId) return;
    setLoadError('');
    loadStationData(stationId).catch((err) => setLoadError(err.message));
  }, [stationId, loadStationData]);

  // Mức chia lưu theo từng phiên, danh sách phiên không có nên lấy số server đã tính
  useEffect(() => {
    if (!isPartner || !sessionsReady || !stationId) return undefined;
    let stale = false;
    const today = vnDay.format(new Date());
    getRevenueReport(`from=${today}&to=${today}`)
      .then(({ byStation }) => {
        if (stale) return;
        setShare({ of: stationId, value: byStation.find((s) => String(s.stationId) === stationId)?.partnerShare ?? 0 });
      })
      .catch(() => {
        if (!stale) setShare(null);
      });
    return () => {
      stale = true;
    };
  }, [isPartner, sessionsReady, stationId, closedKey]);

  const reloadStations = () =>
    Promise.all([loadStations(), stationId && loadStationData(stationId)]).then(() => setLoadError(''));

  useSocketResync(() => {
    reloadStations().catch(() => {});
    loadIncidents(incidentView).catch(() => {});
  });

  async function retry() {
    setRetrying(true);
    await Promise.all([
      reloadStations().catch((err) => setLoadError(err.message)),
      loadIncidents(incidentView).catch((err) => setIncidentError(err.message)),
    ]);
    setRetrying(false);
  }

  // Nhãn ghi giờ mất kết nối chứ không ghi loadedAt: qua mốc đổi giá chỉ danh sách trạm được tải lại,
  // phiên và cảnh báo vẫn cũ
  useEffect(() => {
    if (!isLive) return undefined;
    return () => setDroppedAt(Date.now());
  }, [isLive]);

  // Trang mở qua mốc đổi giá thì tải lại giá. Cộng 5 giây phòng đồng hồ máy chạy nhanh hơn server.
  const nextPriceAt = nextPriceChange(stations?.flatMap((s) => s.ports) ?? []);
  useEffect(() => {
    if (!nextPriceAt) return undefined;
    const t = setTimeout(() => loadStations().catch(() => {}), Math.max(0, nextPriceAt - Date.now()) + 5000);
    return () => clearTimeout(t);
  }, [nextPriceAt, loadedAt, loadStations]);

  // port:update phát cho mọi trạm, chỉ lấy cổng thuộc trạm đang xem
  useSocketEvent('port:update', (p) => {
    setStations((list) =>
      list?.map((s) => ({
        ...s,
        ports: s.ports.map((port) =>
          port.id === p.portId
            ? {
                ...port,
                status: p.status,
                online: p.online,
                ...(p.serviceStatus !== undefined ? { serviceStatus: p.serviceStatus } : {}),
              }
            : port,
        ),
      })),
    );
  });

  useSocketEvent('port:hold', (p) => {
    setStations((list) =>
      list?.map((s) => ({
        ...s,
        ports: s.ports.map((port) => (port.id === p.portId ? { ...port, reservedUntil: p.reservedUntil } : port)),
      })),
    );
  });

  useSocketEvent('session:update', (session) => {
    // Chưa tải xong thì sessions còn là của trạm khác, danh sách sắp về sẽ thay hết
    if (!sessionsReady || !station?.ports.some((p) => p.id === session.portId)) return;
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

  // inReview: thao tác bấm từ khu "Phiên cần kiểm tra" thì kết quả hiện ngay dưới khu đó
  function startAction(inReview = false) {
    setActionError('');
    setActionDone('');
    setActionInReview(inReview);
  }

  // Đổi điều kiện tìm thì đếm lại từ đầu danh sách
  function showPast(nextSearch, nextFilter) {
    setSearch(nextSearch);
    setFilter(nextFilter);
    setPastLimit(SESSIONS_SHOWN);
  }

  function cancelClosing() {
    setClosing(null);
    closeOpenerRef.current?.focus();
  }

  function cancelResolving() {
    setResolving(null);
    resolveOpenerRef.current?.focus();
  }

  async function toggleMaintenance(port) {
    const toMaintenance = port.serviceStatus !== 'maintenance';
    if (
      toMaintenance &&
      !window.confirm(
        `Bật bảo trì Cổng ${port.portNumber}? Tài xế sẽ không sạc được ở cổng này, lượt giữ trụ nếu có sẽ bị huỷ.`,
      )
    )
      return;
    startAction();
    setPortBusy(port.id);
    try {
      const result = await api.patch(`/ports/${port.id}/service`, {
        serviceStatus: toMaintenance ? 'maintenance' : 'in_service',
      });
      setStations((list) =>
        list.map((s) => ({ ...s, ports: s.ports.map((p) => (p.id === port.id ? { ...p, ...result.port } : p)) })),
      );
      setActionDone(
        toMaintenance ? `Cổng ${port.portNumber} đang bảo trì.` : `Cổng ${port.portNumber} hoạt động lại.`,
      );
    } catch (err) {
      setActionError(err.message);
    } finally {
      setPortBusy(null);
    }
  }

  async function submitForceClose(e) {
    e.preventDefault();
    startAction(closing.inReview);
    if (!closing.note.trim()) {
      setClosing({ ...closing, error: 'Hãy nhập ghi chú' });
      return;
    }
    setClosing({ ...closing, error: '' });
    setSubmitting(true);
    try {
      const closed = await api.post(`/sessions/${closing.session.id}/force-close`, {
        energyKwh: Number(closing.energyKwh),
        note: closing.note.trim(),
      });
      setSessions((list) => list.map((s) => (s.id === closed.id ? closed : s)));
      setClosing(null);
      setActionDone(`Đã đóng phiên #${closed.id}: ${formatKwh(closed.energyKwh)}, ${formatVnd(closed.cost ?? 0)}.`);
    } catch (err) {
      setClosing((c) => c && { ...c, error: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function stop(s) {
    if (!window.confirm(`Dừng phiên #${s.id}? Tài xế chỉ trả phần điện đã sạc.`)) return;
    startAction(s.needsReview);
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
    if (!resolving.note.trim()) {
      setResolving({ ...resolving, error: 'Hãy nhập ghi chú' });
      return;
    }
    setResolving({ ...resolving, error: '' });
    setSubmitting(true);
    try {
      await api.patch(`/incidents/${resolving.id}/resolve`, { note: resolving.note.trim() });
      setActionDone(`Đã đóng sự cố #${resolving.id}.`);
      setResolving(null);
      loadIncidents(incidentView).catch((err) => setIncidentError(err.message));
    } catch (err) {
      setResolving((r) => r && { ...r, error: err.message });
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

  const liveChip = (text, tone) =>
    isLive ? (
      <span className={`ops-chip ops-chip--${tone}`}>
        <span className="ops-dot ops-dot--pulse keep-motion" aria-hidden="true" />
        {text}
      </span>
    ) : (
      <span className="ops-chip ops-chip--neutral" title="Chưa nhận được cập nhật trực tiếp từ trạm">
        Dữ liệu lúc {formatTime(droppedAt ?? loadedAt)}
      </span>
    );

  const portOf = (portId) => station?.ports.find((p) => p.id === portId);
  // Vừa đổi trạm thì sessions còn là của trạm cũ cho tới khi tải xong
  const stationSessions = sessionsReady ? sessions : [];
  const stats = station ? todayStats(station, stationSessions) : null;
  const stationIncidents = incidents.filter((i) => i.stationId === station?.id);
  // Phiên đang mở hiện hết, không tính vào giới hạn của bảng bên dưới. Phiên cần kiểm tra có khu riêng ở đầu trang
  const openSessions = stationSessions.filter((s) => OPEN_STATES.includes(s.state));
  const reviewSessions = openSessions.filter((s) => s.needsReview);
  const liveSessions = openSessions.filter((s) => !s.needsReview);
  const pastSessions = stationSessions.filter((s) => !OPEN_STATES.includes(s.state));
  const filterFields = [
    {
      name: 'port',
      label: 'Cổng',
      options: (station?.ports ?? []).map((p) => ({
        value: String(p.id),
        label: p.code ?? `Cổng ${p.portNumber}`,
        test: (s) => s.portId === p.id,
      })),
    },
    RESULT_FIELD,
  ];
  const needle = plain(search.trim());
  const isFiltering = needle !== '' || Object.values(filter).some(Boolean);
  const foundSessions = pastSessions.filter((s) => searchText(s).includes(needle) && matchesFilter(s, filter, filterFields));
  const shownSessions = foundSessions.slice(0, pastLimit);
  // force-close chỉ admin gọi được, khi phiên đang sạc và (cổng offline hoặc phiên needsReview)
  const canForceClose = (s) =>
    user?.role === 'admin' && s.state === 'charging' && (s.needsReview || portOf(s.portId)?.online === false);
  const canStop = (s) => (s.state === 'starting' || s.state === 'charging') && !s.stopRequestedAt;

  const liveItem = (s) => {
    const stopping = s.state !== 'finished' && !!s.stopRequestedAt;
    const st = stopping ? { text: 'Đang dừng…', tone: 'warn' } : SESSION_STATE[s.state];
    return (
      <li key={s.id} className={`ops-live__item${s.needsReview ? ' ops-live__item--down' : ''}`}>
        <div className="ops-live__main">
          <strong className="ops-live__port">{s.portCode ?? '—'}</strong>
          <span className={`ops-chip ops-chip--${st.tone}`}>{st.text}</span>
          {s.needsReview && <span className="ops-chip ops-chip--down">Cần kiểm tra</span>}
        </div>
        <p className="ops-live__figure">{formatKwh(s.energyKwh)}</p>
        <p className="form-note">
          Từ {formatDateTime(s.startedAt)} · {driverText(s)}
        </p>
        {stopping && (
          <p className="form-note" role="status">
            {portOf(s.portId)?.online === false
              ? 'Đã gửi lệnh dừng. Trụ đang mất kết nối, có mạng lại sẽ dừng.'
              : 'Đã gửi lệnh dừng, đang chờ trụ trả lời.'}
          </p>
        )}
        {(canStop(s) || canForceClose(s)) && (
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
                onClick={(e) => {
                  closeOpenerRef.current = e.currentTarget;
                  startAction();
                  setClosing({ session: s, inReview: s.needsReview, energyKwh: String(s.energyKwh), note: '' });
                }}
              >
                Đóng tay
              </Button>
            )}
          </div>
        )}
      </li>
    );
  };

  const closeForm = closing && (
    <form key={closing.session.id} onSubmit={submitForceClose} className="ops-inline-form">
      <h3 className="ops-card__title">Đóng tay phiên #{closing.session.id}</h3>
      <p className="form-note">
        Nhập số điện đọc trên công tơ của cổng. Hệ thống chỉ nhận từ {formatKwh(closing.session.energyKwh)} (số đo
        cuối) tới số đo cuối cộng {portOf(closing.session.portId)?.maxPowerKw ?? '—'} kW × thời gian mất tín hiệu. Thao tác được ghi audit.
      </p>
      <Input
        id="force-energy"
        autoFocus
        label="Điện năng cuối (kWh)"
        type="number"
        // Trình duyệt đếm bước từ min. Để 0.01 với min 0.049 thì 0.2 cũng bị từ chối
        step="any"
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
      {closing.error && (
        <p className="ops-banner ops-banner--err" role="alert">
          {closing.error}
        </p>
      )}
      <div className="ops-actions ops-actions--start">
        <Button variant="secondary" onClick={cancelClosing}>
          Thôi
        </Button>
        <Button type="submit" disabled={submitting} aria-busy={submitting || undefined}>
          {submitting ? 'Đang đóng…' : 'Đóng phiên'}
        </Button>
      </div>
    </form>
  );

  const actionBanner = (actionError || actionDone) && (
    <p className={`ops-banner ops-banner--${actionError ? 'err' : 'ok'}`} role={actionError ? 'alert' : 'status'}>
      {actionError || actionDone}
    </p>
  );

  return (
    <div className="ops-page">
      <header className="ops-head">
        <div className="ops-head__row">
          <div>
            <h1 className="ops-title">{station ? station.name : user?.role === 'admin' ? 'Vận hành trạm' : 'Quản lý trạm'}</h1>
            <p className="ops-lead">
              Theo dõi cổng, phiên sạc và sự cố của trạm theo thời gian thực.
            </p>
          </div>
          {stations?.length > 1 && (
            <StationPicker
              stations={stations}
              value={station?.id}
              onChange={(id) => {
                // Form đang mở, bộ lọc (có ô chọn cổng) là của trạm cũ, không mang sang trạm mới
                setStationId(String(id));
                setClosing(null);
                setResolving(null);
                showPast('', NO_FILTER);
                startAction();
              }}
            />
          )}
        </div>
      </header>

      {/* Đang đóng tay thì giữ khu này tới khi xong: WebSocket có thể báo phiên đã đóng trước khi POST trả về */}
      {(reviewSessions.length > 0 || closing?.inReview) && (
        <section className="ops-card ops-review" aria-label="Phiên cần kiểm tra">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Phiên cần kiểm tra</h2>
            {liveChip('Cập nhật trực tiếp', 'free')}
          </div>
          <p className="ops-review__hint">
            Số điện trụ gửi về có lúc bất thường, hoặc trụ dừng không rõ lý do. Đối chiếu số kWh ở đây với công tơ của cổng.
            {reviewSessions.some((s) => s.state === 'charging') &&
              (user?.role === 'admin'
                ? ' Số lệch thì bấm "Đóng tay" và nhập số trên công tơ.'
                : ' Số lệch thì báo quản trị viên đóng tay trước khi dừng phiên.')}
          </p>
          <ul className="ops-live">{reviewSessions.map(liveItem)}</ul>
          {closing?.inReview && closeForm}
        </section>
      )}
      {actionInReview && actionBanner}

      {stats && (
        <section className={`ops-kpis ops-kpis--${isPartner ? 5 : 4}`} aria-label="Số liệu hôm nay">
          <div className="ops-kpi ops-kpi--forest">
            <span className="ops-kpi__label">Cổng đang sạc</span>
            <span className="ops-kpi__value">
              {stats.charging}
              <span className="ops-kpi__unit">/{stats.ports}</span>
            </span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Phiên sạc hôm nay</span>
            <span className="ops-kpi__value">{sessionsReady ? stats.sessions : '—'}</span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Điện đã sạc hôm nay</span>
            <span className="ops-kpi__value">
              {sessionsReady ? (
                <>
                  {stats.energyKwh.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}
                  <span className="ops-kpi__unit"> kWh</span>
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <div className="ops-kpi">
            <span className="ops-kpi__label">Doanh thu hôm nay</span>
            <span className="ops-kpi__value">{sessionsReady ? formatVnd(stats.revenue) : '—'}</span>
          </div>
          {isPartner && (
            <div className="ops-kpi">
              <span className="ops-kpi__label">Bạn được nhận hôm nay</span>
              <span className="ops-kpi__value">{share?.of === stationId ? formatVnd(share.value) : '—'}</span>
            </div>
          )}
        </section>
      )}

      {(loadError || incidentError) && (
        <div>
          <p className="ops-banner ops-banner--err" role="alert">
            {loadError || incidentError}
          </p>
          <div className="ops-actions ops-actions--start ops-retry">
            <Button className="btn--sm" disabled={retrying} aria-busy={retrying || undefined} onClick={retry}>
              Thử lại
            </Button>
          </div>
        </div>
      )}

      {stations?.length === 0 && (
        <p className="ops-card ops-card--pad ops-empty">
          {user?.role === 'admin'
            ? 'Chưa có trạm nào. Tạo trạm ở trang Trạm & cổng.'
            : 'Bạn chưa được phân công quản lý trạm nào. Liên hệ admin để được phân công.'}
        </p>
      )}

      {alerts.length > 0 && (
        <section className="ops-card ops-alert-card" aria-label="Cảnh báo" aria-live="polite">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Cảnh báo</h2>
            {liveChip('Trực tiếp', 'warn')}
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

      {!actionInReview && actionBanner}

      {station && (
          <section className="ops-card" aria-label="Cổng sạc">
            <div className="ops-card__head">
              <h2 className="ops-card__title">Cổng sạc</h2>
              {liveChip('Cập nhật trực tiếp', 'free')}
            </div>
            <div className="ops-card__body">
              <div className="ops-ports-grid">
                {station.ports.map((port) => {
                  const state = portState(port);
                  const inMaintenance = port.serviceStatus === 'maintenance';
                  const activeSession = stationSessions.find((s) => (s.state === 'starting' || s.state === 'charging') && s.portId === port.id);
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
                      {isPartner && port.pricePerKwh != null && station.partnerSharePercent != null && (
                        <p className="ops-port__meta">
                          Bạn nhận {formatPrice(Math.round((port.pricePerKwh * station.partnerSharePercent) / 100))} ({station.partnerSharePercent}%)
                        </p>
                      )}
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
          </section>
      )}

      {station && (
        <section className="ops-card" aria-label="Phiên sạc">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Phiên sạc</h2>
            {liveChip('Cập nhật trực tiếp', 'free')}
          </div>
          {!sessionsReady ? (
            loadError ? (
              <p className="ops-empty">Chưa tải được phiên sạc của trạm này.</p>
            ) : (
              <p className="ops-loading" role="status">Đang tải…</p>
            )
          ) : stationSessions.length === 0 ? (
            <p className="ops-empty">Trạm chưa có phiên sạc nào.</p>
          ) : (
            <>
              {liveSessions.length === 0 ? (
                <p className="ops-empty">
                  {reviewSessions.length === 0 ? 'Không có phiên nào đang chạy.' : 'Không có phiên nào khác đang chạy.'}
                </p>
              ) : (
                <ul className="ops-live" aria-label="Phiên đang chạy">
                  {liveSessions.map(liveItem)}
                </ul>
              )}
              {pastSessions.length > 0 && (
                <FilterBar
                  key={stationId}
                  id="past"
                  search={search}
                  onSearch={(text) => showPast(text, filter)}
                  placeholder="Tìm mã cổng, phiên, tài xế"
                  fields={filterFields}
                  filter={filter}
                  onApply={(next) => showPast(search, next)}
                />
              )}
              {pastSessions.length > 0 && foundSessions.length === 0 && (
                <div className="ops-empty" role="status">
                  <p>Không có phiên nào khớp.</p>
                  <Button variant="secondary" className="btn--sm" onClick={() => showPast('', NO_FILTER)}>
                    Xoá tìm kiếm và bộ lọc
                  </Button>
                </div>
              )}
              {shownSessions.length > 0 && (
                <div className="ops-table-wrap">
                  <table className="ops-table ops-table--fold">
                    <caption className="ops-table__caption">
                      {isFiltering ? `${foundSessions.length} phiên khớp` : `${shownSessions.length} phiên gần nhất đã kết thúc`}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Cổng</th>
                        <th scope="col">Bắt đầu</th>
                        <th scope="col" className="num">
                          Tiền
                        </th>
                        <th scope="col" className="ops-table__toggle-col">
                          <span className="visually-hidden">Chi tiết</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownSessions.map((s) => {
                        const isOpen = openSessionId === s.id;
                        const problem = problemText(s);
                        const toggle = () => setOpenSessionId(isOpen ? null : s.id);
                        return (
                          <Fragment key={s.id}>
                            <tr className={`ops-row--pick${s.needsReview ? ' ops-row--down' : ''}`} onClick={toggle}>
                              <td>
                                <strong>{s.portCode ?? '—'}</strong>
                                {problem && <p className="form-note">{problem}</p>}
                                {s.needsReview && <p className="form-note">Cần kiểm tra</p>}
                              </td>
                              <td>{formatDateTime(s.startedAt)}</td>
                              <td className="num">{s.cost == null ? '—' : formatVnd(s.cost)}</td>
                              <td className="ops-table__toggle-col">
                                <FoldButton open={isOpen} controls={`session-${s.id}`} label={`Chi tiết phiên #${s.id}`} onClick={toggle} />
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="ops-detail" id={`session-${s.id}`}>
                                <td colSpan={4}>
                                  <dl className="ops-facts">
                                    <div><dt>Mã phiên</dt><dd>#{s.id}</dd></div>
                                    <div><dt>Tài xế</dt><dd>{s.userId == null ? '—' : `#${s.userId}`}</dd></div>
                                    <div><dt>Điện năng</dt><dd>{formatKwh(s.energyKwh)}</dd></div>
                                    <div><dt>Trạng thái</dt><dd>{SESSION_STATE[s.state]?.text ?? s.state ?? '—'}</dd></div>
                                    <div><dt>Lý do dừng</dt><dd>{STAFF_REASON_LABEL[s.endReason] ?? '—'}</dd></div>
                                  </dl>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <ShowMore
                shown={shownSessions.length}
                total={foundSessions.length}
                unit="phiên"
                onMore={() => setPastLimit(pastLimit + SESSIONS_SHOWN)}
              />
            </>
          )}
          {!closing?.inReview && closeForm}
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
          {stationIncidents.length === 0 && incidentError ? (
            <p className="ops-empty">Chưa tải được danh sách sự cố.</p>
          ) : stationIncidents.length === 0 ? (
            <p className="ops-empty">
              {incidentView === 'open' ? 'Trạm không có sự cố nào chưa đóng.' : 'Chưa có sự cố nào đã đóng.'}
            </p>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Sự cố</th>
                    <th scope="col" className="ops-table__opt">Cổng</th>
                    <th scope="col" className="ops-table__opt">Mở lúc</th>
                    <th scope="col" className="ops-table__opt">Chi tiết</th>
                    <th scope="col" className="ops-table__opt">Trạng thái</th>
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {stationIncidents.map((i) => {
                    const state = incidentState(i);
                    const chip = <span className={`ops-chip ops-chip--${state.tone}`}>{state.text}</span>;
                    const detail = (
                      <>
                        {i.detail ?? '—'}
                        {i.note && <p className="form-note">Ghi chú: {i.note}</p>}
                      </>
                    );
                    return (
                      <tr key={i.id} className={state.tone === 'down' ? 'ops-row--down' : undefined}>
                        <td>
                          {INCIDENT_LABEL[i.type] ?? i.type}
                          <div className="ops-table__sub">
                            {chip}
                            <p>Cổng {i.portNumber} · {formatDateTime(i.openedAt)}</p>
                            <div>{detail}</div>
                          </div>
                        </td>
                        <td className="ops-table__opt">Cổng {i.portNumber}</td>
                        <td className="ops-table__opt">{formatDateTime(i.openedAt)}</td>
                        <td className="ops-table__opt">{detail}</td>
                        <td className="ops-table__opt">{chip}</td>
                        <td className="num">
                          {!i.resolvedAt && (
                            <Button
                              variant="secondary"
                              className="btn--sm"
                              onClick={(e) => {
                                resolveOpenerRef.current = e.currentTarget;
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
            <form key={resolving.id} onSubmit={submitResolve} className="ops-inline-form">
              <h3 className="ops-card__title">Đóng sự cố #{resolving.id}</h3>
              <Input
                id="resolve-note"
                autoFocus
                label="Đã xử lý thế nào"
                required
                maxLength={1000}
                placeholder="Vd: đã kiểm tra quạt tản nhiệt, nhiệt độ về bình thường"
                value={resolving.note}
                onChange={(e) => setResolving({ ...resolving, note: e.target.value })}
              />
              {resolving.error && (
                <p className="ops-banner ops-banner--err" role="alert">
                  {resolving.error}
                </p>
              )}
              <div className="ops-actions ops-actions--start">
                <Button variant="secondary" onClick={cancelResolving}>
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
