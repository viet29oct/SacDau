import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { rememberPayment } from '../utils/lastPayment';
import ChatAssistant from '../components/assistant/ChatAssistant';
import '../styles/history.css';

const FALLBACK_CONFIG = { unitPricePerKwh: 3500, bookingDepositVnd: 20000 };
const TWO_HOURS = 2 * 60 * 60 * 1000;
const CHECKIN_WINDOW = 15 * 60 * 1000;

const STATUS_LABEL = {
  pending: 'Chờ trả cọc',
  confirmed: 'Đã cọc',
  checked_in: 'Đã check-in',
  completed: 'Hoàn thành',
  cancelled: 'Đã huỷ',
  no_show: 'Không đến',
};

// Lý do do backend đặt; owner/admin huỷ kèm lý do tự gõ thì hiện nguyên văn
const CANCEL_REASON = {
  payment_timeout: 'Hết 5 phút giữ chỗ mà chưa nhận được tiền cọc',
  driver_cancel: 'Bạn đã huỷ',
  staff_cancel: 'Quản lý trạm đã huỷ',
};

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const pad = (n) => String(n).padStart(2, '0');
const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const kwh = (n) => (Number(n) || 0).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const dayOf = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
};

function fmtCardTime(startIso, endIso) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (start.toDateString() === end.toDateString()) return `${clock(start)}–${clock(end)}`;
  return `${dayOf(start)} ${clock(start)} – ${dayOf(end)} ${clock(end)}`;
}

// Tài xế huỷ được pending bất cứ lúc nào, confirmed trước giờ bắt đầu (contracts.md mục 4)
function canCancel(b) {
  if (b.status === 'pending') return true;
  return b.status === 'confirmed' && new Date(b.startTime) > new Date();
}

function isUpcomingBooking(b, now) {
  if (b.status === 'pending') {
    return Boolean(b.holdExpiresAt && new Date(b.holdExpiresAt) > now);
  }
  if (b.status === 'confirmed' || b.status === 'checked_in') {
    return new Date(b.endTime) > now;
  }
  return false;
}

export default function BookingsPage() {
  const [bookings, setBookings] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [stations, setStations] = useState([]);
  const [config, setConfig] = useState(FALLBACK_CONFIG);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(null); // { id, action: 'pay' | 'cancel' | 'paySession' }
  const [confirmCancelId, setConfirmCancelId] = useState(null);
  const [activeTab, setActiveTab] = useState(null);
  const [expandedKeys, setExpandedKeys] = useState({});
  // Dòng đang xem chi tiết ở cột phải (màn rộng); null thì lấy dòng đầu tiên
  const [selectedKey, setSelectedKey] = useState(null);
  const [now, setNow] = useState(() => new Date());

  const upcomingTabRef = useRef(null);
  const pastTabRef = useRef(null);

  const load = useCallback(async () => {
    const [b, s, st] = await Promise.all([
      api.get('/bookings/me'),
      api.get('/sessions/me'),
      api.get('/stations'),
    ]);
    const current = new Date();
    setBookings(b);
    setSessions(s);
    setStations(st);
    setLoadError('');
    setActiveTab((prev) => prev ?? (b.some((x) => isUpcomingBooking(x, current)) ? 'upcoming' : 'past'));
  }, []);

  useEffect(() => {
    load().catch((err) => setLoadError(err.message));
    api.get('/config').then((c) => setConfig({ ...FALLBACK_CONFIG, ...c })).catch(() => {});
  }, [load]);

  const hasUpcomingPending = useMemo(
    () => (bookings ?? []).some((b) => b.status === 'pending' && b.holdExpiresAt && new Date(b.holdExpiresAt) > now),
    [bookings, now],
  );

  useEffect(() => {
    const stepMs = hasUpcomingPending ? 1000 : 30000;
    const t = setInterval(() => setNow(new Date()), stepMs);
    return () => clearInterval(t);
  }, [hasUpcomingPending]);

  const earliestHoldEnd = useMemo(() => {
    let min = 0;
    for (const b of bookings ?? []) {
      if (b.status === 'pending' && b.holdExpiresAt) {
        const t = new Date(b.holdExpiresAt).getTime();
        if (t > Date.now() && (!min || t < min)) min = t;
      }
    }
    return min;
  }, [bookings]);

  useEffect(() => {
    if (!earliestHoldEnd) return undefined;
    const delay = Math.max(0, earliestHoldEnd - Date.now()) + 1000;
    const t = setTimeout(() => {
      load().catch(() => {});
    }, delay);
    return () => clearTimeout(t);
  }, [earliestHoldEnd, load]);

  const portIndex = useMemo(() => {
    const map = {};
    for (const s of stations) {
      for (const p of s.ports ?? []) {
        map[p.id] = { station: s, port: p };
      }
    }
    return map;
  }, [stations]);

  const { upcoming, past, monthSummary } = useMemo(() => {
    if (!bookings || !sessions) {
      return { upcoming: [], past: [], monthSummary: { count: 0, kwh: 0, cost: 0 } };
    }

    const sessionByBooking = new Map();
    const bookingIds = new Set(bookings.map((b) => b.id));
    for (const s of sessions) {
      if (s.bookingId != null && !s.unauthorized) {
        sessionByBooking.set(s.bookingId, s);
      }
    }

    const up = [];
    const pastList = [];

    for (const b of bookings) {
      const session = sessionByBooking.get(b.id) ?? null;
      if (isUpcomingBooking(b, now)) {
        up.push({ ...b, key: `b-${b.id}`, session });
      } else {
        pastList.push({ ...b, key: `b-${b.id}`, session });
      }
    }

    for (const s of sessions) {
      if (!s.unauthorized && s.endedAt && (s.bookingId == null || !bookingIds.has(s.bookingId))) {
        pastList.push({
          key: `s-${s.id}`,
          id: `s-${s.id}`,
          portId: s.portId,
          startTime: s.startedAt,
          endTime: s.endedAt,
          status: 'completed',
          session: s,
        });
      }
    }

    up.sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
    pastList.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

    const curMonth = now.getMonth();
    const curYear = now.getFullYear();
    let count = 0;
    let totalKwh = 0;
    let totalCost = 0;
    for (const item of [...up, ...pastList]) {
      if (item.status === 'cancelled') continue;
      const d = new Date(item.startTime);
      if (d.getMonth() === curMonth && d.getFullYear() === curYear) {
        count += 1;
        totalKwh += Number(item.session?.energyKwh) || 0;
        totalCost += Number(item.session?.cost) || 0;
      }
    }

    return {
      upcoming: up,
      past: pastList,
      monthSummary: { month: curMonth + 1, count, kwh: totalKwh, cost: totalCost },
    };
  }, [bookings, sessions, now]);

  const pastGroups = useMemo(() => {
    const groups = [];
    const byKey = new Map();
    for (const item of past) {
      const d = new Date(item.startTime);
      const month = d.getMonth() + 1;
      const year = d.getFullYear();
      const key = `${year}-${month}`;
      let group = byKey.get(key);
      if (!group) {
        group = { key, month, year, items: [], totalCost: 0 };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
      if (item.session) {
        group.totalCost += Number(item.session.cost) || 0;
      }
    }
    return groups;
  }, [past]);

  // Dựng lại link VNPay của khoản cọc còn pending; hết 5 phút giữ chỗ thì backend báo lỗi
  async function pay(b) {
    setActionError('');
    setBusy({ id: b.id, action: 'pay' });
    try {
      const { paymentUrl } = await api.get(`/payments/${b.depositPaymentId}/checkout`);
      window.location.assign(paymentUrl);
    } catch (err) {
      setActionError(err.message);
      setBusy(null);
    }
  }

  async function paySession(s) {
    setActionError('');
    setBusy({ id: s.id, action: 'paySession' });
    try {
      const { paymentId, paymentUrl } = await api.post('/payments', { chargingSessionId: s.id });
      // Trang /payment-result dùng paymentId này để tra đúng khoản tiền phiên sạc
      rememberPayment({ paymentId, purpose: 'session', sessionId: s.id });
      window.location.assign(paymentUrl);
    } catch (err) {
      setActionError(err.message);
      setBusy(null);
    }
  }

  async function cancel(b) {
    setActionError('');
    setBusy({ id: b.id, action: 'cancel' });
    try {
      const updated = await api.patch(`/bookings/${b.id}/cancel`, {});
      setBookings((list) => list.map((x) => (x.id === b.id ? updated : x)));
      setConfirmCancelId(null);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(null);
    }
  }

  // Màn rộng: chọn dòng để xem chi tiết ở cột phải. Điện thoại: mở hoá đơn ngay dưới dòng
  function toggleRow(key) {
    setSelectedKey(key);
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function onTabKeyDown(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = currentTab === 'upcoming' ? 'past' : 'upcoming';
      setActiveTab(next);
      (next === 'upcoming' ? upcomingTabRef : pastTabRef).current?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveTab('upcoming');
      upcomingTabRef.current?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveTab('past');
      pastTabRef.current?.focus();
    }
  }

  const ready = bookings !== null && sessions !== null;

  if (loadError && !ready) {
    return (
      <div className="hs">
        <section className="hs-error" role="alert">
          <p>{loadError}</p>
          <button
            type="button"
            className="btn btn--primary hs-cta"
            onClick={() => {
              setLoadError('');
              load().catch((err) => setLoadError(err.message));
            }}
          >
            Thử lại
          </button>
        </section>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="hs" aria-busy="true">
        <p className="visually-hidden" role="status">
          Đang tải lịch sử…
        </p>
        <div className="hs-skel hs-skel--head keep-motion" />
        <div className="hs-skel hs-skel--tabs keep-motion" />
        <div className="hs-skel hs-skel--card keep-motion" />
        <div className="hs-skel hs-skel--card keep-motion" />
      </div>
    );
  }

  const currentTab = activeTab ?? (upcoming.length > 0 ? 'upcoming' : 'past');

  const selectedItem = past.find((i) => i.key === selectedKey) ?? past[0] ?? null;

  // Chọn từ biểu đồ: màn rộng hiện ở cột phải; điện thoại mở hoá đơn dưới dòng và cuộn tới dòng đó
  function pickFromTimeline(item) {
    setSelectedKey(item.key);
    if (window.matchMedia('(max-width: 60rem)').matches) {
      if (item.session) setExpandedKeys((prev) => ({ ...prev, [item.key]: true }));
      requestAnimationFrame(() => document.getElementById(`hs-row-${item.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    }
  }

  // Dòng thời gian: mỗi hàng là một trạm, mỗi chấm là một lượt; chấm to theo kWh, màu theo tình trạng tiền
  function renderTimeline() {
    const DAY = 86400000;
    const today = new Date(now);
    today.setHours(23, 59, 59, 999);
    const oldest = Math.min(...past.map((i) => new Date(i.startTime).getTime()));
    const from = new Date(Math.min(oldest, today.getTime() - 29 * DAY));
    from.setHours(0, 0, 0, 0);
    const span = today.getTime() - from.getTime();
    const x = (t) => ((t - from.getTime()) / span) * 100;

    const lanes = new Map();
    for (const item of past) {
      const st = portIndex[item.portId]?.station;
      const key = st?.id ?? 'none';
      if (!lanes.has(key)) lanes.set(key, { key, name: st?.name ?? 'Trạm đã ngừng', items: [] });
      lanes.get(key).items.push(item);
    }
    const rows = [...lanes.values()].sort((a, b) => b.items.length - a.items.length);
    const maxKwh = Math.max(1, ...past.map((i) => Number(i.session?.energyKwh) || 0));

    const ticks = [];
    const days = Math.round(span / DAY);
    const step = days > 60 ? 14 : 7;
    for (let t = today.getTime(); t >= from.getTime(); t -= step * DAY) ticks.push(t);

    let n = 0;
    return (
      <section className="hs-tl keep-motion" aria-labelledby="hs-tl-h">
        <div className="hs-tl__head">
          <h2 id="hs-tl-h" className="hs-tl__title">Dòng thời gian</h2>
          <ul className="hs-tl__legend" aria-label="Chú thích">
            <li><i className="hs-dot hs-dot--paid" /> Đã trả</li>
            <li><i className="hs-dot hs-dot--debt" /> Còn nợ</li>
            <li><i className="hs-dot hs-dot--off" /> Huỷ / không đến</li>
            <li className="hs-tl__size">Chấm càng to, sạc càng nhiều kWh</li>
          </ul>
        </div>
        <div className="hs-tl__grid">
          {rows.map((lane) => (
            <div key={lane.key} className="hs-tl__lane">
              <span className="hs-tl__name">{lane.name}</span>
              <div className="hs-tl__track">
                {lane.items.map((item) => {
                  const t = new Date(item.startTime);
                  const s = item.session;
                  const tone = !s ? 'off' : s.paymentStatus === 'unpaid' ? 'debt' : 'paid';
                  const size = s ? 12 + Math.round(((Number(s.energyKwh) || 0) / maxKwh) * 14) : 11;
                  const label = s
                    ? `${dayOf(t)} · ${lane.name} · ${kwh(s.energyKwh)} kWh · ${vnd(s.cost)}${tone === 'debt' ? ' · còn nợ' : ''}`
                    : `${dayOf(t)} · ${lane.name} · ${STATUS_LABEL[item.status] ?? 'Hết hạn giữ chỗ'}`;
                  const idx = n++;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={`hs-tl__dot hs-dot hs-dot--${tone}${item.key === selectedItem?.key ? ' is-selected' : ''} keep-motion`}
                      style={{ left: `${x(t.getTime())}%`, '--s': `${size}px`, '--i': idx }}
                      aria-label={label}
                      aria-pressed={item.key === selectedItem?.key}
                      onClick={() => pickFromTimeline(item)}
                    >
                      <span className="hs-tl__tip" aria-hidden="true">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="hs-tl__lane hs-tl__lane--axis" aria-hidden="true">
            <span />
            <div className="hs-tl__track">
              {ticks.map((t, i) => (
                <span key={t} className="hs-tl__tick" style={{ left: `${x(t)}%` }}>
                  {i === 0 ? 'Hôm nay' : dayOf(new Date(t))}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  }

  function renderDetail(item) {
    const where = portIndex[item.portId] ?? null;
    const start = new Date(item.startTime);
    const end = new Date(item.endTime);
    const s = item.session;
    const head = (
      <header className="hs-det__head">
        <p className="hs-det__eyebrow">{WEEKDAYS[start.getDay()]}, {dayOf(start)}/{start.getFullYear()}</p>
        <h2 className="hs-det__title">{where?.station?.name ?? 'Trạm đã ngừng hoạt động'}</h2>
        {where && <p className="hs-det__sub">Cổng {where.port.portNumber}{where.station.address ? ` · ${where.station.address}` : ''}</p>}
      </header>
    );

    if (!s) {
      let label = 'Hết hạn giữ chỗ';
      let tag = 'hs-tag--cancelled';
      if (item.status === 'cancelled') label = STATUS_LABEL.cancelled;
      else if (item.status === 'no_show') { label = `${STATUS_LABEL.no_show} · mất cọc`; tag = 'hs-tag--noshow'; }
      else if (item.status === 'completed') { label = STATUS_LABEL.completed; tag = 'hs-tag--done'; }
      const reason = item.cancelReason ? (CANCEL_REASON[item.cancelReason] ?? item.cancelReason) : '';
      return (
        <div key={item.key} className="hs-det keep-motion">
          {head}
          <span className={`hs-tag ${tag}`}>{label}</span>
          <dl className="hs-det__rows">
            <div><dt>Khung giờ đã đặt</dt><dd>{clock(start)}–{clock(end)}</dd></div>
            {item.depositAmount != null && <div><dt>Tiền cọc</dt><dd>{vnd(item.depositAmount)}</dd></div>}
            {reason && <div><dt>Lý do</dt><dd>{reason}</dd></div>}
          </dl>
          <p className="hs-det__note">Lượt này không có phiên sạc nên không phát sinh tiền điện.</p>
        </div>
      );
    }

    const isDebt = s.paymentStatus === 'unpaid';
    const isBusy = busy?.id === s.id && busy?.action === 'paySession';
    const started = new Date(s.startedAt);
    const ended = new Date(s.endedAt);
    const mins = Math.max(0, Math.round((ended - started) / 60000));
    const idleFee = Number(s.idleFee) || 0;
    const depositApplied = Number(s.depositApplied ?? item.depositAmount ?? config.bookingDepositVnd) || 0;
    return (
      <div key={item.key} className={`hs-det${isDebt ? ' hs-det--debt' : ''} keep-motion`}>
        {head}
        <div className="hs-det__total">
          <span>{vnd(s.cost)}</span>
          <span className={`hs-tag ${isDebt ? 'hs-tag--debt' : 'hs-tag--paid'}`}>{isDebt ? `Còn nợ ${vnd(s.amountDue)}` : 'Đã trả'}</span>
        </div>
        <div className="hs-eq">
          <span className="hs-eq__chip"><b>{kwh(s.energyKwh)}</b> kWh</span>
          <span className="hs-eq__op" aria-label="nhân">×</span>
          <span className="hs-eq__chip"><b>{vnd(config.unitPricePerKwh)}</b> mỗi kWh</span>
          {idleFee > 0 && (
            <>
              <span className="hs-eq__op" aria-label="cộng">+</span>
              <span className="hs-eq__chip hs-eq__chip--warn"><b>{vnd(idleFee)}</b> phí đỗ quá giờ</span>
            </>
          )}
        </div>
        <div className="hs-split" role="img" aria-label={isDebt && s.amountDue > 0 ? `Cọc đã trả ${vnd(depositApplied)}, còn ${vnd(s.amountDue)}` : `Cọc đã trả ${vnd(depositApplied)}, đã trả đủ`}>
          <span className="hs-split__paid" style={{ flexGrow: depositApplied || 1 }}>Cọc {vnd(depositApplied)}</span>
          {isDebt && s.amountDue > 0 ? (
            <span className="hs-split__due" style={{ flexGrow: s.amountDue }}>Còn {vnd(s.amountDue)}</span>
          ) : (
            <span className="hs-split__done" style={{ flexGrow: Math.max(1, (Number(s.cost) || 0) - depositApplied) }}>Đã trả đủ</span>
          )}
        </div>
        <dl className="hs-det__rows">
          <div><dt>Bắt đầu sạc</dt><dd>{clock(started)}</dd></div>
          <div><dt>Kết thúc</dt><dd>{clock(ended)}</dd></div>
          <div><dt>Thời lượng</dt><dd>{mins >= 60 ? `${Math.floor(mins / 60)} giờ ${mins % 60} phút` : `${mins} phút`}</dd></div>
          {Number(s.idleMinutes) > 0 && <div><dt>Đỗ quá giờ</dt><dd>{s.idleMinutes} phút</dd></div>}
          <div><dt>Tiền điện</dt><dd>{vnd(s.energyCost ?? (Number(s.cost) || 0) - idleFee)}</dd></div>
          <div><dt>Cọc đã trừ</dt><dd>−{vnd(depositApplied)}</dd></div>
          <div className="hs-det__due"><dt>{isDebt ? 'Còn phải trả' : 'Đã thanh toán'}</dt><dd>{vnd(isDebt ? s.amountDue : s.cost)}</dd></div>
        </dl>
        {isDebt && (
          <button type="button" className="btn btn--primary hs-det__pay" disabled={isBusy} aria-busy={isBusy || undefined} onClick={() => paySession(s)}>
            {isBusy ? 'Đang mở VNPay…' : `Trả ${vnd(s.amountDue)} qua VNPay`}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="hs">
      <header className="hs-head">
        <h1 className="hs-title">Lịch sử</h1>
        {monthSummary.count > 0 && (
          <p className="hs-summary">
            Tháng {monthSummary.month}: {monthSummary.count} lượt · {kwh(monthSummary.kwh)} kWh · {vnd(monthSummary.cost)}
          </p>
        )}
      </header>

      {actionError && (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      )}

      <div className="hs-tabs" role="tablist" aria-label="Phân loại lịch sử">
        <button
          ref={upcomingTabRef}
          id="hs-tab-upcoming"
          type="button"
          role="tab"
          className="hs-tab"
          aria-selected={currentTab === 'upcoming'}
          aria-controls="hs-panel"
          tabIndex={currentTab === 'upcoming' ? 0 : -1}
          onClick={() => setActiveTab('upcoming')}
          onKeyDown={onTabKeyDown}
        >
          Sắp tới
          {upcoming.length > 0 && <span className="hs-tab__count">({upcoming.length})</span>}
        </button>
        <button
          ref={pastTabRef}
          id="hs-tab-past"
          type="button"
          role="tab"
          className="hs-tab"
          aria-selected={currentTab === 'past'}
          aria-controls="hs-panel"
          tabIndex={currentTab === 'past' ? 0 : -1}
          onClick={() => setActiveTab('past')}
          onKeyDown={onTabKeyDown}
        >
          Đã qua
        </button>
      </div>

      {currentTab === 'past' && past.length > 0 && renderTimeline()}

      <section
        id="hs-panel"
        key={currentTab}
        role="tabpanel"
        aria-labelledby={`hs-tab-${currentTab}`}
        className="hs-panel keep-motion"
      >
        {currentTab === 'upcoming' ? (
          upcoming.length === 0 ? (
            <div className="hs-empty">
              <p>Chưa có lượt sắp tới</p>
              <Link className="btn btn--primary hs-cta" to="/stations">
                Tìm trạm
              </Link>
            </div>
          ) : (
            <ul className="hs-list">
              {upcoming.map((b) => {
                const where = portIndex[b.portId] ?? null;
                const start = new Date(b.startTime);
                const kind = b.status === 'checked_in' ? 'checkedin' : b.status;
                const deposit = b.depositAmount ?? config.bookingDepositVnd;
                const isBusy = busy?.id === b.id;
                const left = b.holdExpiresAt ? new Date(b.holdExpiresAt) - now : 0;
                const urgent = b.status === 'pending' && left < 60 * 1000;
                const loc = where?.station?.location;

                return (
                  <li key={b.id} className={`hs-card hs-card--${kind}`}>
                    <div className="hs-date" aria-label={`${start.getDate()}/${start.getMonth() + 1} ${WEEKDAYS[start.getDay()]}`}>
                      <span className="hs-date__day">{start.getDate()}</span>
                      <span className="hs-date__wd">{WEEKDAYS[start.getDay()]}</span>
                    </div>

                    <div className="hs-card__body">
                      <div className="hs-card__top">
                        <div className="hs-card__meta">
                          <p className="hs-card__station">
                            {where ? `${where.station.name} · Cổng ${where.port.portNumber}` : 'Trạm đã ngừng hoạt động'}
                          </p>
                          <p className="hs-card__time">{fmtCardTime(b.startTime, b.endTime)}</p>
                        </div>

                        {b.status === 'pending' && (
                          <span className={`hs-chip hs-chip--pending${urgent ? ' hs-chip--urgent' : ''}`} role="timer">
                            Chờ cọc · {mmss(left)}
                          </span>
                        )}
                        {b.status === 'confirmed' && (
                          <span className="hs-chip hs-chip--confirmed">{STATUS_LABEL.confirmed}</span>
                        )}
                        {b.status === 'checked_in' && (
                          <span className="hs-chip hs-chip--checkedin">{STATUS_LABEL.checked_in}</span>
                        )}
                      </div>

                      {b.status === 'confirmed' && (
                        <div className="hs-code-wrap">
                          <span className="hs-code-label">Mã check-in</span>
                          <div
                            className="hs-code"
                            aria-label={b.checkInCode ? `Mã check-in ${String(b.checkInCode).split('').join(' ')}` : 'Chưa có mã check-in'}
                          >
                            {b.checkInCode ? (
                              String(b.checkInCode)
                                .split('')
                                .map((digit, idx) => (
                                  <span key={idx} className="hs-code__digit">
                                    {digit}
                                  </span>
                                ))
                            ) : (
                              <span className="hs-code__digit">—</span>
                            )}
                          </div>
                        </div>
                      )}

                      {b.status === 'checked_in' && (
                        <p className="hs-hint">
                          {b.session && !b.session.endedAt
                            ? `Đang sạc · ${kwh(b.session.energyKwh)} kWh (rút sạc để kết thúc phiên)`
                            : `Cắm sạc trước ${clock(new Date(start.getTime() + CHECKIN_WINDOW))}`}
                        </p>
                      )}

                      <div className="hs-actions">
                        {b.status === 'pending' && b.depositPaymentId && (
                          <button
                            type="button"
                            className="btn btn--primary hs-cta"
                            disabled={isBusy}
                            aria-busy={(isBusy && busy.action === 'pay') || undefined}
                            onClick={() => pay(b)}
                          >
                            {isBusy && busy.action === 'pay' ? 'Đang mở VNPay…' : `Trả cọc ${vnd(deposit)}`}
                          </button>
                        )}

                        {b.status === 'confirmed' && loc && (
                          <a
                            className="btn btn--primary hs-cta"
                            href={`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Chỉ đường
                          </a>
                        )}

                        {canCancel(b) && confirmCancelId !== b.id && (
                          <button
                            type="button"
                            className="hs-cancel-btn"
                            disabled={isBusy}
                            onClick={() => setConfirmCancelId(b.id)}
                          >
                            Huỷ
                          </button>
                        )}
                      </div>

                      {confirmCancelId === b.id && (
                        <div className="hs-confirm keep-motion" role="alertdialog" aria-labelledby={`hs-confirm-${b.id}`}>
                          <p id={`hs-confirm-${b.id}`} className="hs-confirm__msg">
                            {b.status === 'pending'
                              ? 'Chưa trả cọc nên không mất gì.'
                              : start - now >= TWO_HOURS
                                ? `Huỷ trước 2 giờ: cọc ${vnd(deposit)} sẽ được hoàn.`
                                : `Còn dưới 2 giờ: huỷ bây giờ sẽ mất cọc ${vnd(deposit)}.`}
                          </p>
                          <div className="hs-confirm__actions">
                            <button type="button" disabled={isBusy} onClick={() => setConfirmCancelId(null)}>
                              Giữ lượt này
                            </button>
                            <button
                              type="button"
                              className="btn hs-danger"
                              disabled={isBusy}
                              aria-busy={(isBusy && busy.action === 'cancel') || undefined}
                              onClick={() => cancel(b)}
                            >
                              {isBusy && busy.action === 'cancel' ? 'Đang huỷ…' : 'Huỷ lượt'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        ) : pastGroups.length === 0 ? (
          <div className="hs-empty">
            <p>Chưa có lịch sử sạc</p>
          </div>
        ) : (
          <div className="hs-groups">
            {pastGroups.map((g) => (
              <section key={g.key} className="hs-group">
                <div className="hs-group__head">
                  <h2 className="hs-group__title">Tháng {g.month}/{g.year}</h2>
                  <p className="hs-group__meta">
                    {g.items.length} lượt · {vnd(g.totalCost)}
                  </p>
                </div>

                <table className="hs-tbl">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      <th scope="col" className="hs-tbl__opt">Ngày</th>
                      <th scope="col" className="hs-tbl__opt hs-tbl__num">Điện</th>
                      <th scope="col" className="hs-tbl__num">Tiền</th>
                      <th scope="col" className="hs-tbl__st">Trạng thái</th>
                      <th scope="col" className="hs-tbl__act"><span className="hs-sr">Thao tác</span></th>
                    </tr>
                  </thead>
                  <tbody>
                  {g.items.map((item) => {
                    const where = portIndex[item.portId] ?? null;
                    const stationName = where?.station?.name ?? 'Trạm đã ngừng hoạt động';
                    const start = new Date(item.startTime);
                    const s = item.session;

                    if (s) {
                      const isOpen = Boolean(expandedKeys[item.key]);
                      const isDebt = s.paymentStatus === 'unpaid';
                      const isBusy = busy?.id === s.id && busy?.action === 'paySession';
                      const panelId = `hs-inv-${item.key}`;
                      const started = new Date(s.startedAt);
                      const ended = new Date(s.endedAt);
                      const idleFee = Number(s.idleFee) || 0;
                      const depositApplied = Number(s.depositApplied ?? item.depositAmount ?? config.bookingDepositVnd) || 0;

                      return (
                        <Fragment key={item.key}>
                          <tr
                            id={`hs-row-${item.key}`}
                            className={`hs-tr hs-tr--pick${isDebt ? ' hs-tr--debt' : ''}${isOpen ? ' is-open' : ''}${item.key === selectedItem?.key ? ' is-selected' : ''}`}
                            onClick={() => toggleRow(item.key)}
                          >
                            <td>
                              <span className="hs-row__station">{stationName}</span>
                              <span className="hs-tbl__sub">{dayOf(start)} · {kwh(s.energyKwh)} kWh</span>
                            </td>
                            <td className="hs-tbl__opt">{dayOf(start)}</td>
                            <td className="hs-tbl__opt hs-tbl__num">{kwh(s.energyKwh)} kWh</td>
                            <td className="hs-tbl__num">
                              <b>{vnd(s.cost)}</b>
                              <span className={`hs-tag hs-tbl__mtag ${isDebt ? 'hs-tag--debt' : 'hs-tag--paid'}`}>{isDebt ? 'Còn nợ' : 'Đã trả'}</span>
                            </td>
                            <td className="hs-tbl__st">
                              <span className={`hs-tag ${isDebt ? 'hs-tag--debt' : 'hs-tag--paid'}`}>{isDebt ? 'Còn nợ' : 'Đã trả'}</span>
                            </td>
                            <td className="hs-tbl__act">
                              {isDebt && (
                                <button
                                  type="button"
                                  className="btn btn--primary hs-row__pay"
                                  disabled={isBusy}
                                  aria-busy={isBusy || undefined}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    paySession(s);
                                  }}
                                >
                                  {isBusy ? 'Đang mở…' : 'Trả'}
                                </button>
                              )}
                              <button
                                type="button"
                                className="hs-tbl__toggle"
                                aria-expanded={isOpen}
                                aria-controls={panelId}
                                aria-label={`${isOpen ? 'Ẩn' : 'Xem'} hoá đơn phiên ${dayOf(start)} tại ${stationName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleRow(item.key);
                                }}
                              >
                                <span className="hs-row__chev keep-motion" aria-hidden="true">▾</span>
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="hs-tr-inv">
                              <td colSpan={6}>
                                <div id={panelId} className="hs-invoice keep-motion">
                                  <div className="hs-eq">
                                    <span className="hs-eq__chip">
                                      <b>{kwh(s.energyKwh)}</b> kWh
                                    </span>
                                    <span className="hs-eq__op" aria-label="nhân">
                                      ×
                                    </span>
                                    <span className="hs-eq__chip">
                                      <b>{vnd(config.unitPricePerKwh)}</b> mỗi kWh
                                    </span>
                                    {idleFee > 0 && (
                                      <>
                                        <span className="hs-eq__op" aria-label="cộng">
                                          +
                                        </span>
                                        <span className="hs-eq__chip hs-eq__chip--warn">
                                          <b>{vnd(idleFee)}</b> phí đỗ quá giờ
                                        </span>
                                      </>
                                    )}
                                    <span className="hs-eq__op" aria-label="bằng">
                                      =
                                    </span>
                                    <span className="hs-eq__sum">{vnd(s.cost)}</span>
                                  </div>
    
                                  <div
                                    className="hs-split"
                                    role="img"
                                    aria-label={
                                      isDebt && s.amountDue > 0
                                        ? `Cọc đã trả ${vnd(depositApplied)}, còn ${vnd(s.amountDue)}`
                                        : `Cọc đã trả ${vnd(depositApplied)}, đã trả đủ`
                                    }
                                  >
                                    <span className="hs-split__paid" style={{ flexGrow: depositApplied || 1 }}>
                                      Cọc đã trả {vnd(depositApplied)}
                                    </span>
                                    {isDebt && s.amountDue > 0 ? (
                                      <span className="hs-split__due" style={{ flexGrow: s.amountDue }}>
                                        Còn {vnd(s.amountDue)}
                                      </span>
                                    ) : (
                                      <span
                                        className="hs-split__done"
                                        style={{ flexGrow: Math.max(1, (Number(s.cost) || 0) - depositApplied) }}
                                      >
                                        Đã trả đủ
                                      </span>
                                    )}
                                  </div>
    
                                  <p className="hs-invoice__time">
                                    Phiên sạc: {clock(started)}–{clock(ended)} · {dayOf(started)}/{started.getFullYear()}
                                  </p>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    }

                    let tagClass = 'hs-tag--cancelled';
                    let tagLabel = 'Hết hạn giữ chỗ';
                    let reason = '';

                    if (item.status === 'cancelled') {
                      tagClass = 'hs-tag--cancelled';
                      tagLabel = STATUS_LABEL.cancelled;
                      reason = item.cancelReason ? (CANCEL_REASON[item.cancelReason] ?? item.cancelReason) : '';
                    } else if (item.status === 'no_show') {
                      tagClass = 'hs-tag--noshow';
                      tagLabel = `${STATUS_LABEL.no_show} · mất cọc`;
                    } else if (item.status === 'completed') {
                      tagClass = 'hs-tag--done';
                      tagLabel = STATUS_LABEL.completed;
                    }

                    return (
                      <tr
                        key={item.key}
                        id={`hs-row-${item.key}`}
                        className={`hs-tr hs-tr--pick hs-tr--muted${item.key === selectedItem?.key ? ' is-selected' : ''}`}
                        onClick={() => setSelectedKey(item.key)}
                      >
                        <td>
                          <span className="hs-row__station">{stationName}</span>
                          <span className="hs-tbl__sub">{dayOf(start)}</span>
                        </td>
                        <td className="hs-tbl__opt">{dayOf(start)}</td>
                        <td className="hs-tbl__opt hs-tbl__num">—</td>
                        <td className="hs-tbl__num">
                          <span className="hs-tbl__dash">—</span>
                          <span className={`hs-tag hs-tbl__mtag ${tagClass}`}>{tagLabel}</span>
                        </td>
                        <td className="hs-tbl__st">
                          <span className={`hs-tag ${tagClass}`}>{tagLabel}</span>
                          {reason && <span className="hs-reason">{reason}</span>}
                        </td>
                        <td className="hs-tbl__act">
                          <button
                            type="button"
                            className="hs-tbl__toggle hs-tbl__toggle--wide"
                            aria-label={`Xem chi tiết lượt ${dayOf(start)} tại ${stationName}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedKey(item.key);
                            }}
                          >
                            <span className="hs-row__chev keep-motion" aria-hidden="true">▾</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        )}
      </section>

      {/* Cột phải (màn rộng): chi tiết dòng đang chọn ở tab Đã qua */}
      <aside className="hs-slot" aria-label="Chi tiết" aria-live="polite">
        {currentTab === 'past' && selectedItem && renderDetail(selectedItem)}
      </aside>

      <ChatAssistant />
    </div>
  );
}
