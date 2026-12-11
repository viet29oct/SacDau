import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { rememberPayment } from '../utils/lastPayment';
import { useSocketEvent } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import DemoBar from '../components/dev/DemoBar';
import ChatAssistant from '../components/assistant/ChatAssistant';
import { SleepFigureArt, SleepMoon } from '../components/driver/SleepArt';
import '../styles/driver.css';

// Trang chủ tài xế (specs/003-app-restyle, A1): một thẻ lớn nói "việc cần làm lúc này",
// đổi theo tình trạng; bên dưới chỉ còn lượt sắp tới và lịch sử ngắn.
// Thứ tự ưu tiên khi trùng: đang sạc > còn nợ > chờ cọc > đã check-in > đã cọc > chưa có gì.

const FALLBACK_CONFIG = { unitPricePerKwh: 3500, bookingDepositVnd: 20000, idleFeePerMin: 1000, idleFeeCap: 100000, serviceOpenHour: 6, serviceCloseHour: 22 };
const ALERTS_SHOWN = 3;
const TWO_HOURS = 2 * 60 * 60 * 1000;
const CHECKIN_WINDOW = 15 * 60 * 1000;

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const kwh = (n) => (Number(n) || 0).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const pad = (n) => String(n).padStart(2, '0');
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a, b) => a.toDateString() === b.toDateString();

// "hôm nay", "mai", hoặc "T7 13/12"
function dayLabel(d, now) {
  if (sameDay(d, now)) return 'hôm nay';
  const tmr = new Date(now);
  tmr.setDate(now.getDate() + 1);
  if (sameDay(d, tmr)) return 'mai';
  const wd = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()];
  return `${wd} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

// "2 giờ 10 phút", "8 phút", "dưới 1 phút"
function span(ms) {
  if (ms < 60e3) return 'dưới 1 phút';
  const m = Math.floor(ms / 60e3);
  const h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)} ngày ${h % 24} giờ`;
  return h ? `${h} giờ ${m % 60} phút` : `${m} phút`;
}
const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
};

// Tên gọi: tiếng Việt lấy chữ cuối ("Nguyễn Văn An" → "An")
const firstName = (name = '') => name.trim().split(/\s+/).pop() || 'bạn';

// Đồng hồ chung của trang, nhảy mỗi giây chỉ khi cần đếm giây
function useNow(stepMs) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

// Hiện dần khi cuộn tới; nếu observer không hỗ trợ thì giữ nguyên hiển thị
function useScrollReveal(ref, trigger) {
  useEffect(() => {
    if (!trigger) return undefined;
    const el = ref.current;
    if (!el || el.dataset.reveal === 'in') return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      el.dataset.reveal = 'in';
      return undefined;
    }
    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.94) {
      el.dataset.reveal = 'in';
      return undefined;
    }
    el.dataset.reveal = 'wait';
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          el.dataset.reveal = 'in';
          io.disconnect();
        }
      },
      { threshold: 0.08 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, trigger]);
}

// Thanh vạch kiểu pin: filled/total vạch sáng
// Hoá đơn dạng hình: [kWh] × [giá] = tổng, rồi một thanh chia "cọc đã trả" và "còn phải trả"
function Bill({ kwhUsed, unitPrice, energyCost, idleFee = 0, deposit, due, live }) {
  // Tạm tính theo số kWh đang hiển thị (làm tròn 0,01) để phép nhân trên màn hình khớp
  const energy = energyCost ?? (Math.round((Number(kwhUsed) || 0) * 100) / 100) * unitPrice;
  const total = energy + (Number(idleFee) || 0);
  const rest = due ?? Math.max(0, total - deposit);
  const covered = Number(deposit) || 0;
  const hasIdle = Number(idleFee) > 0;
  return (
    <div className="dv-bill">
      <div className="dv-eq">
        <span className="dv-eq__chip dv-eq__item keep-motion" style={{ '--i': 0 }}><b>{kwh(kwhUsed)}</b> kWh</span>
        <span className="dv-eq__op dv-eq__item keep-motion" style={{ '--i': 1 }} aria-label="nhân">×</span>
        <span className="dv-eq__chip dv-eq__item keep-motion" style={{ '--i': 2 }}><b>{unitPrice.toLocaleString('vi-VN')}đ</b> mỗi kWh</span>
        {hasIdle && (
          <>
            <span className="dv-eq__op dv-eq__item keep-motion" style={{ '--i': 3 }} aria-label="cộng">+</span>
            <span className="dv-eq__chip dv-eq__chip--warn dv-eq__item keep-motion" style={{ '--i': 4 }}><b>{vnd(idleFee)}</b> đỗ quá giờ</span>
          </>
        )}
        <span className="dv-eq__op dv-eq__item keep-motion" style={{ '--i': hasIdle ? 5 : 3 }} aria-label="bằng">=</span>
        <span className="dv-eq__sum dv-eq__item keep-motion" style={{ '--i': hasIdle ? 6 : 4 }}>{vnd(Math.max(total, deposit))}{live && <small>tạm tính</small>}</span>
      </div>
      <div className="dv-split" role="img" aria-label={`Cọc ${vnd(covered)} đã trả, còn ${vnd(rest)} phải trả`}>
        <span className="dv-split__paid keep-motion" style={{ flexGrow: covered }}>Cọc đã trả {vnd(covered)}</span>
        {rest > 0 && <span className="dv-split__due keep-motion" style={{ flexGrow: rest }}>Còn {vnd(rest)}</span>}
      </div>
      {rest === 0 && <p className="dv-bill__hint dv-rise keep-motion" style={{ '--d': '0.95s' }}>{live ? 'Tiền cọc đang trả đủ cho lượt sạc này.' : 'Dưới mức cọc vẫn tính bằng tiền cọc.'}</p>}
    </div>
  );
}

// Dòng thời gian 2 làn: lúc được check-in và lúc được sạc
function Timeline({ winOpen, start, winClose, end, now }) {
  const t0 = winOpen.getTime();
  const len = end.getTime() - t0;
  const pos = (d) => `${Math.min(100, Math.max(0, ((d - t0) / len) * 100))}%`;
  const nowIn = now >= winOpen && now <= end;
  return (
    <div className="dv-tl" role="img" aria-label={`Check-in từ ${clock(winOpen)} đến ${clock(winClose)}, sạc từ ${clock(start)} đến ${clock(end)}`}>
      <div className="dv-tl__lane">
        <span className="dv-tl__band dv-tl__band--win keep-motion" style={{ left: 0, width: pos(winClose) }}>
          Check-in <b>{clock(winOpen)}–{clock(winClose)}</b>
        </span>
      </div>
      <div className="dv-tl__lane">
        <span className="dv-tl__band dv-tl__band--slot keep-motion" style={{ left: pos(start), right: 0 }}>
          Sạc <b>{clock(start)}–{clock(end)}</b>
        </span>
      </div>
      {nowIn && <span className="dv-tl__now keep-motion" style={{ left: pos(now) }}><i>Bây giờ</i></span>}
    </div>
  );
}

function Meter({ filled, total = 10, tone = 'lime', label, animate = false }) {
  return (
    <div className={`dv-meter dv-meter--${tone}${animate ? ' dv-meter--anim' : ''}`} role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => {
        const on = i < filled;
        const tip = animate && on && i === filled - 1;
        const cls = [on ? 'is-on' : '', animate ? 'keep-motion' : '', tip ? 'is-tip' : ''].filter(Boolean).join(' ');
        return <i key={i} className={cls || undefined} style={animate ? { '--i': i } : undefined} />;
      })}
    </div>
  );
}

// Hành trình một lượt sạc; thẻ lớn đánh dấu bước đang ở
const STEPS = ["Chờ cọc", "Đã cọc", "Check-in", "Đang sạc", "Thanh toán"];
const STEP_OF = { pending: 0, confirmed: 1, checkedin: 2, charging: 3, unpaid: 4, none: -1 };

function Steps({ kind }) {
  const at = STEP_OF[kind];
  const ref = useRef(null);
  // Trên điện thoại thanh này cuộn ngang: kéo bước hiện tại vào tầm nhìn
  useEffect(() => {
    const now = ref.current?.querySelector('[aria-current]');
    if (now) ref.current.scrollLeft = now.offsetLeft - 18;
  }, [at]);
  return (
    <ol ref={ref} className="dv-steps" aria-label="Tiến trình lượt sạc">
      {STEPS.map((label, i) => {
        const cls = i < at ? "is-done" : i === at ? `is-now${kind === "unpaid" ? " is-bad" : ""}` : "";
        return (
          <li key={label} className={`dv-step dv-step--in keep-motion ${cls}`} style={{ '--d': `${0.2 + i * 0.11}s` }} aria-current={i === at ? "step" : undefined}>
            <i aria-hidden="true">{i < at ? "✓" : i + 1}</i>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

function pickState({ bookings, sessions, now }) {
  const live = sessions.find((s) => !s.endedAt && !s.unauthorized);
  if (live) return { kind: 'charging', session: live, booking: bookings.find((b) => b.id === live.bookingId) };
  const debt = sessions.find((s) => s.endedAt && s.paymentStatus === 'unpaid' && s.amountDue > 0);
  if (debt) return { kind: 'unpaid', session: debt };
  const pending = bookings.find((b) => b.status === 'pending' && b.holdExpiresAt && new Date(b.holdExpiresAt) > now);
  if (pending) return { kind: 'pending', booking: pending };
  const checked = bookings.find((b) => b.status === 'checked_in' && new Date(b.endTime) > now);
  if (checked) return { kind: 'checkedin', booking: checked };
  const next = bookings
    .filter((b) => b.status === 'confirmed' && new Date(b.endTime) > now)
    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime))[0];
  if (next) return { kind: 'confirmed', booking: next };
  return { kind: 'none' };
}

export default function DriverDashboardPage() {
  const { user } = useAuth();
  const [bookings, setBookings] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [stations, setStations] = useState([]);
  const [config, setConfig] = useState(FALLBACK_CONFIG);
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(''); // 'pay' | 'deposit' | 'cancel'
  const [actionError, setActionError] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const upcomingRef = useRef(null);
  const historyRef = useRef(null);

  const load = useCallback(async () => {
    const [b, s, st] = await Promise.all([api.get('/bookings/me'), api.get('/sessions/me'), api.get('/stations')]);
    setBookings(b);
    setSessions(s);
    setStations(st);
    setLoadError('');
  }, []);

  useEffect(() => {
    load().catch((err) => setLoadError(err.message));
    api.get('/config').then((c) => setConfig({ ...FALLBACK_CONFIG, ...c })).catch(() => {});
  }, [load]);

  useSocketEvent('session:update', (session) => {
    if (session.userId !== user?.id) return;
    setSessions((list) => [session, ...(list ?? []).filter((s) => s.id !== session.id)]);
  });
  useSocketEvent('alert', (a) => {
    setAlerts((list) => [{ ...a, at: Date.now() }, ...list].slice(0, ALERTS_SHOWN));
  });

  const ready = bookings !== null && sessions !== null;
  const roughNow = useNow(30e3);
  const state = useMemo(
    () => (ready ? pickState({ bookings, sessions, now: roughNow }) : null),
    [ready, bookings, sessions, roughNow],
  );
  // Chỉ đếm từng giây khi màn hình đang có đồng hồ đếm ngược hoặc phiên đang chạy
  const ticking = state?.kind === 'pending' || state?.kind === 'charging' || state?.kind === 'checkedin';
  const now = useNow(ticking ? 1000 : 30e3);
  const revealKey = ready ? state.kind : '';
  useScrollReveal(upcomingRef, revealKey);
  useScrollReveal(historyRef, revealKey);

  // Phiên đang chạy: hỏi lại mỗi 20 giây phòng khi mất WebSocket
  useEffect(() => {
    if (state?.kind !== 'charging') return undefined;
    const t = setInterval(() => load().catch(() => {}), 20e3);
    return () => clearInterval(t);
  }, [state?.kind, load]);

  // Hết giờ giữ chỗ → tải lại để thẻ chuyển trạng thái
  const holdEnds = state?.kind === 'pending' ? new Date(state.booking.holdExpiresAt).getTime() : 0;
  useEffect(() => {
    if (!holdEnds) return undefined;
    const t = setTimeout(() => load().catch(() => {}), Math.max(0, holdEnds - Date.now()) + 1500);
    return () => clearTimeout(t);
  }, [holdEnds, load]);

  const portIndex = useMemo(() => {
    const map = {};
    for (const s of stations) for (const p of s.ports) map[p.id] = { station: s, port: p };
    return map;
  }, [stations]);
  const where = (portId) => portIndex[portId] ?? null;

  async function payDeposit(b) {
    setActionError('');
    setBusy('deposit');
    try {
      const { paymentUrl } = await api.get(`/payments/${b.depositPaymentId}/checkout`);
      window.location.assign(paymentUrl);
    } catch (err) {
      setActionError(err.message);
      setBusy('');
    }
  }
  async function paySession(s) {
    setActionError('');
    setBusy('pay');
    try {
      const { paymentId, paymentUrl } = await api.post('/payments', { chargingSessionId: s.id });
      // Trang /payment-result dùng paymentId này để tra đúng khoản tiền phiên sạc
      rememberPayment({ paymentId, purpose: 'session', sessionId: s.id });
      window.location.assign(paymentUrl);
    } catch (err) {
      setActionError(err.message);
      setBusy('');
    }
  }
  async function cancel(b) {
    setActionError('');
    setBusy('cancel');
    try {
      const updated = await api.patch(`/bookings/${b.id}/cancel`, {});
      setBookings((list) => list.map((x) => (x.id === b.id ? updated : x)));
      setConfirmCancel(false);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy('');
    }
  }

  if (loadError && !ready) {
    return (
      <div className="dv">
        <section className="dv-hero dv-hero--light" role="alert">
          <p className="dv-eyebrow">Không tải được dữ liệu</p>
          <p className="dv-hero__lead">{loadError}</p>
          <button type="button" className="btn btn--primary" onClick={() => load().catch((e) => setLoadError(e.message))}>
            Thử lại
          </button>
        </section>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="dv" aria-busy="true">
        <p className="visually-hidden" role="status">Đang tải trang của bạn…</p>
        <div className="dv-skel dv-skel--title" />
        <div className="dv-grid">
          <div className="dv-skel dv-skel--hero" />
          <div className="dv-skel dv-skel--side" />
        </div>
      </div>
    );
  }

  const hello = `Chào ${firstName(user?.name)},`;
  const focus = state.booking ? where(state.booking.portId) : state.session ? where(state.session.portId) : null;
  const focusStation = focus?.station;

  // Lượt sắp tới khác lượt đang hiện trên thẻ lớn
  const upcoming = bookings
    .filter((b) => (b.status === 'confirmed' || b.status === 'pending') && new Date(b.endTime) > now && b.id !== state.booking?.id)
    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime))
    .slice(0, 3);
  const history = sessions.filter((s) => s.endedAt && !s.unauthorized).slice(0, 4);

  const hour = now.getHours();
  const open = hour >= config.serviceOpenHour && hour < config.serviceCloseHour;
  const heroKey = state.kind === 'none' ? (open ? 'none-open' : 'none-closed') : state.kind;
  const freeStations = stations.filter((s) => s.ports.some((p) => p.status === 'idle' && p.serviceStatus === 'in_service' && p.online)).length;

  const steps = state.kind === 'none' ? null : <Steps kind={state.kind} />;
  let title;
  let hero;
  switch (state.kind) {
    case 'charging': {
      const s = state.session;
      const started = new Date(s.startedAt);
      const end = state.booking ? new Date(state.booking.endTime) : null;
      const total = end ? end - started : 0;
      const ratio = total > 0 ? Math.min(1, (now - started) / total) : 0;
      title = <>Bạn đang sạc ở <em>{focusStation?.name ?? 'trạm'}</em>.</>;
      hero = (
        <section key={heroKey} className="dv-hero dv-hero--charging keep-motion" aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow"><span className="dv-live keep-motion" aria-hidden="true" />Đang sạc · {focus ? `Cổng ${focus.port.portNumber}` : ''}</p>
            <p className="dv-chip dv-chip--dark">Từ {clock(started)} · {span(now - started)}</p>
          </div>
          <div className="dv-figure dv-rise dv-rise--slow keep-motion" style={{ '--d': '0.36s' }} aria-live="polite">
            <span className="dv-figure__num">{kwh(s.energyKwh)}</span>
            <span className="dv-figure__unit">kWh</span>
          </div>
          {/* Server chỉ trừ cọc lúc đóng phiên, nên khi đang sạc depositApplied còn là 0 */}
          <Bill live kwhUsed={s.energyKwh} unitPrice={config.unitPricePerKwh} idleFee={s.idleFee} deposit={s.depositApplied || state.booking?.depositAmount || config.bookingDepositVnd} />
          {end && (
            <div className="dv-hero__meter dv-rise keep-motion" style={{ '--d': '0.52s' }}>
              <Meter animate filled={Math.round(ratio * 10)} label={`Đã dùng ${Math.round(ratio * 100)}% khung giờ đặt`} />
              <span>Khung giờ đặt tới {clock(end)}</span>
            </div>
          )}
          <p className="dv-hero__note dv-rise keep-motion" style={{ '--d': '0.78s' }}>Rút dây sạc là phiên kết thúc; hệ thống tính tiền theo số kWh đo ở cổng.</p>
          {/* Cảnh báo pin đầy đi qua WebSocket nên chỉ tới khi trang đang mở; chưa có thông báo đẩy */}
          <p className="dv-hero__heads-up dv-rise keep-motion" style={{ '--d': '0.84s' }}>
            Pin đầy mà chưa rút sau 15 phút sẽ tính thêm {vnd(config.idleFeePerMin)}/phút. Báo pin đầy chỉ hiện khi bạn
            đang mở trang này, nên hãy để ý giờ hoặc quay lại xem.
          </p>
        </section>
      );
      break;
    }
    case 'unpaid': {
      const s = state.session;
      title = <>Trả nốt tiền <em>phiên vừa sạc</em>.</>;
      hero = (
        <section key={heroKey} className="dv-hero dv-hero--debt keep-motion" aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow"><span className="dv-alert-mark keep-motion" aria-hidden="true">!</span>Cần thanh toán</p>
            <p className="dv-chip">{focusStation?.name ?? 'Phiên'} · {dayLabel(new Date(s.endedAt), now)}</p>
          </div>
          <div className="dv-figure dv-rise keep-motion" style={{ '--d': '0.36s' }}>
            <span className="dv-figure__num dv-surprise keep-motion">{Math.round(s.amountDue).toLocaleString('vi-VN')}</span>
            <span className="dv-figure__unit">đ</span>
          </div>
          <Bill kwhUsed={s.energyKwh} unitPrice={config.unitPricePerKwh} energyCost={s.energyCost} idleFee={s.idleFee} deposit={s.depositApplied} due={s.amountDue} />
          <div className="dv-hero__actions dv-rise keep-motion" style={{ '--d': '0.68s' }}>
            <button type="button" className="btn btn--primary dv-cta" disabled={!!busy} aria-busy={busy === 'pay' || undefined} onClick={() => paySession(s)}>
              {busy === 'pay' ? 'Đang chuyển sang VNPay…' : 'Trả qua VNPay'}
            </button>
          </div>
          <p className="dv-hero__note dv-rise keep-motion" style={{ '--d': '0.78s' }}>Còn nợ thì chưa đặt được lượt mới.</p>
        </section>
      );
      break;
    }
    case 'pending': {
      const b = state.booking;
      const left = new Date(b.holdExpiresAt) - now;
      const urgent = left < 60e3;
      title = <>Trả cọc để <em>giữ chỗ</em>.</>;
      hero = (
        <section key={heroKey} className={`dv-hero dv-hero--pending${urgent ? ' is-urgent' : ''} keep-motion`} aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow">Đang giữ chỗ cho bạn</p>
            <p className="dv-chip">{focusStation?.name} · Cổng {focus?.port.portNumber}</p>
          </div>
          <div className="dv-figure dv-rise keep-motion" style={{ '--d': '0.36s' }} role="timer" aria-label={`Còn ${span(left)} để trả cọc`}>
            <span className="dv-figure__num">{mmss(left)}</span>
            <span className="dv-figure__unit">còn lại</span>
          </div>
          <div className="dv-hero__meter dv-rise keep-motion" style={{ '--d': '0.48s' }}>
            <Meter filled={Math.ceil(left / 30e3)} total={10} tone={urgent ? 'red' : 'lime'} label="Thời gian giữ chỗ còn lại" />
            <span>Hết giờ thì chỗ được nhả cho người khác</span>
          </div>
          <div className="dv-flow dv-rise keep-motion" style={{ '--d': '0.6s' }} aria-label="Tiền cọc được trừ vào tiền sạc">
            <span className="dv-flow__step"><b>{vnd(b.depositAmount ?? config.bookingDepositVnd)}</b> cọc bây giờ</span>
            <i aria-hidden="true">→</i>
            <span className="dv-flow__step">sạc {dayLabel(new Date(b.startTime), now)} <b>{clock(new Date(b.startTime))}–{clock(new Date(b.endTime))}</b></span>
            <i aria-hidden="true">→</i>
            <span className="dv-flow__step dv-flow__step--ok">cọc <b>trừ vào</b> tiền sạc</span>
          </div>
          <div className="dv-hero__actions dv-rise keep-motion" style={{ '--d': '0.72s' }}>
            <button type="button" className="btn btn--primary dv-cta" disabled={!!busy} aria-busy={busy === 'deposit' || undefined} onClick={() => payDeposit(b)}>
              {busy === 'deposit' ? 'Đang chuyển sang VNPay…' : `Trả cọc ${vnd(b.depositAmount ?? config.bookingDepositVnd)}`}
            </button>
            <button type="button" className="dv-textbtn" disabled={!!busy} onClick={() => cancel(b)}>
              {busy === 'cancel' ? 'Đang huỷ…' : 'Huỷ đặt chỗ'}
            </button>
          </div>
        </section>
      );
      break;
    }
    case 'checkedin': {
      const b = state.booking;
      const deadline = new Date(new Date(b.checkedInAt ?? b.startTime).getTime() + CHECKIN_WINDOW);
      title = <>Đã check-in, <em>cắm sạc</em> thôi.</>;
      hero = (
        <section key={heroKey} className="dv-hero dv-hero--ready keep-motion" aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow">Đã check-in</p>
            <p className="dv-chip dv-chip--dark">{focusStation?.name}</p>
          </div>
          <div className="dv-figure dv-rise keep-motion" style={{ '--d': '0.38s' }}>
            <span className="dv-figure__unit">Cổng</span>
            <span className="dv-figure__num dv-port-nudge keep-motion">{focus?.port.portNumber ?? '—'}</span>
          </div>
          <p className="dv-hero__lead dv-rise keep-motion" style={{ '--d': '0.52s' }}>Cắm sạc trước {clock(deadline)} để giữ lượt đặt của bạn.</p>
        </section>
      );
      break;
    }
    case 'confirmed': {
      const b = state.booking;
      const start = new Date(b.startTime);
      const until = start - now;
      const winOpen = new Date(start.getTime() - CHECKIN_WINDOW);
      const winClose = new Date(start.getTime() + CHECKIN_WINDOW);
      const inWindow = now >= winOpen && now <= winClose;
      const lateCancel = until < TWO_HOURS;
      const loc = focusStation?.location;
      title = inWindow
        ? <>Tới giờ check-in ở <em>{focusStation?.name}</em>.</>
        : <>Lượt sạc {dayLabel(start, now)} lúc <em>{clock(start)}</em> đã sẵn sàng.</>;
      hero = (
        <section key={heroKey} className="dv-hero dv-hero--code keep-motion" aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow">Mã check-in</p>
            <p className="dv-chip dv-chip--dark">{inWindow ? 'Đang trong giờ check-in' : `Còn ${span(until)}`}</p>
          </div>
          <p className="dv-code" aria-label={`Mã check-in ${String(b.checkInCode).split('').join(' ')}`}>
            {String(b.checkInCode ?? '------').split('').map((c, i) => (
              <span key={i} className="dv-code__digit keep-motion" style={{ '--i': i }}>{c}</span>
            ))}
          </p>
          <p className="dv-hero__lead dv-rise keep-motion" style={{ '--d': '0.52s' }}>Đưa mã này cho quản lý trạm khi tới nơi.</p>
          <p className="dv-tl__day dv-rise keep-motion" style={{ '--d': '0.62s' }}>{dayLabel(start, now) === 'hôm nay' ? 'Hôm nay' : dayLabel(start, now)} · {focusStation?.name} · Cổng {focus?.port.portNumber}</p>
          <Timeline winOpen={winOpen} start={start} winClose={winClose} end={new Date(b.endTime)} now={now} />
          <div className="dv-hero__actions dv-rise keep-motion" style={{ '--d': '0.78s' }}>
            {loc && (
              <a className="btn btn--primary dv-cta" href={`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`} target="_blank" rel="noreferrer">
                Chỉ đường tới trạm
              </a>
            )}
            {now < start && !confirmCancel && (
              <button type="button" className="dv-textbtn" onClick={() => setConfirmCancel(true)}>Huỷ đặt chỗ</button>
            )}
          </div>
          {confirmCancel && (
            <div className="dv-confirm" role="alertdialog" aria-labelledby="dv-confirm-h">
              <p id="dv-confirm-h">
                {lateCancel
                  ? `Còn dưới 2 giờ tới giờ sạc: huỷ bây giờ sẽ mất cọc ${vnd(b.depositAmount)}.`
                  : `Huỷ trước 2 giờ: cọc ${vnd(b.depositAmount)} sẽ được hoàn.`}
              </p>
              <div className="dv-confirm__actions">
                <button type="button" className="btn btn--sm" onClick={() => setConfirmCancel(false)}>Giữ lượt này</button>
                <button type="button" className="btn btn--sm dv-danger" disabled={!!busy} onClick={() => cancel(b)}>
                  {busy === 'cancel' ? 'Đang huỷ…' : 'Huỷ lượt'}
                </button>
              </div>
            </div>
          )}
        </section>
      );
      break;
    }
    default: {
      title = open ? <>Hôm nay sạc ở <em>đâu</em>?</> : <>Trạm đang <em>nghỉ</em>, đặt trước nhé.</>;
      hero = (
        <section key={heroKey} className={`dv-hero dv-hero--idle${open ? '' : ' dv-hero--closed'} keep-motion`} aria-labelledby="dv-hero-h">
          {steps}
          <div className="dv-hero__top dv-rise keep-motion" style={{ '--d': '0.26s' }}>
            <p id="dv-hero-h" className="dv-eyebrow">Chưa có lượt đặt</p>
            <p className={`dv-chip${open ? '' : ' dv-chip--warn'}`}>
              {open ? `Đang mở cửa tới ${config.serviceCloseHour}:00` : 'Đang đóng cửa'}
            </p>
          </div>
          <div className="dv-figure dv-rise keep-motion" style={{ '--d': '0.38s' }}>
            <span className={`dv-figure__num${open ? '' : ' dv-figure__num--sleep'}`}>
              {!open && <SleepFigureArt />}
              {open ? freeStations : `${config.serviceOpenHour}:00`}
            </span>
            <span className="dv-figure__unit">{open ? 'trạm còn cổng trống lúc này' : 'là giờ mở cửa lại'}</span>
          </div>
          <div className="dv-hero__actions dv-rise keep-motion" style={{ '--d': '0.52s' }}>
            <Link to="/stations" className="btn btn--primary dv-cta">{open ? 'Tìm trạm gần tôi' : 'Đặt trước một chỗ'}</Link>
          </div>
          <p className="dv-hero__note dv-rise keep-motion" style={{ '--d': '0.64s' }}>Giữ chỗ với {vnd(config.bookingDepositVnd)} tiền cọc, được trừ vào tiền sạc.</p>
        </section>
      );
    }
  }

  return (
    <div className="dv">
      <header className="dv-head">
        <p className="dv-hello dv-rise keep-motion" style={{ '--d': '0s' }}>
          Chào <strong className="dv-hello__name">{firstName(user?.name)}</strong>,
        </p>
        <h1 key={heroKey} className="dv-title dv-rise keep-motion" style={{ '--d': '0.12s' }}>{title}</h1>
      </header>

      {alerts.length > 0 && (
        <ul className="dv-alerts" aria-live="polite">
          {alerts.map((a) => (
            <li key={a.at}>
              <span>{a.message}</span>
              <button type="button" aria-label="Đóng thông báo" onClick={() => setAlerts((l) => l.filter((x) => x.at !== a.at))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {actionError && <p className="form-error dv-error" role="alert">{actionError}</p>}

      <div className="dv-grid">
        <div className="dv-main" aria-live="polite">
          {state.kind === 'none' && !open && <SleepMoon />}
          {hero}
        </div>

        <aside className="dv-side" aria-label="Thông tin thêm">
          <section className="dv-card dv-card--price dv-rise keep-motion" style={{ '--d': '0.48s' }}>
            <p className="dv-card__label">Giá sạc</p>
            <p className="dv-card__big">{config.unitPricePerKwh.toLocaleString('vi-VN')}đ<small>mỗi kWh</small></p>
            <ul className="dv-ex" aria-label="Ví dụ tiền sạc">
              {[10, 20, 40].map((k, idx) => (
                <li key={k}>
                  <span>{k} kWh</span>
                  <i className="dv-ex__bar keep-motion" style={{ '--w': `${(k / 40) * 100}%`, '--i': idx }} aria-hidden="true" />
                  <b>{vnd(k * config.unitPricePerKwh)}</b>
                </li>
              ))}
            </ul>
            <ul className="dv-rules">
              <li>Cọc {vnd(config.bookingDepositVnd)} được trừ vào tiền sạc</li>
              <li>Pin đầy mà chưa rút sau 15 phút: +{vnd(config.idleFeePerMin)}/phút</li>
            </ul>
          </section>
        </aside>

        {upcoming.length > 0 && (
          <section ref={upcomingRef} className="dv-upcoming dv-reveal keep-motion" aria-labelledby="dv-up-h">
            <h2 id="dv-up-h" className="dv-h2">Sắp tới</h2>
            <ul>
              {upcoming.map((b, idx) => {
                const w = where(b.portId);
                const st = new Date(b.startTime);
                return (
                  <li key={b.id} className={`dv-up dv-up--${b.status} dv-hist__item keep-motion`} style={{ '--i': idx }}>
                    <p className="dv-up__when">{dayLabel(st, now)} · {clock(st)}–{clock(new Date(b.endTime))}</p>
                    <p className="dv-up__where">{w ? `${w.station.name} · Cổng ${w.port.portNumber}` : `Cổng #${b.portId}`}</p>
                    <p className="dv-up__code">{b.status === 'pending' ? 'Chờ trả cọc' : <>Mã <b>{b.checkInCode}</b></>}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section ref={historyRef} className="dv-history dv-reveal keep-motion" aria-labelledby="dv-hist-h">
          <div className="dv-history__head">
            <h2 id="dv-hist-h" className="dv-h2">Lịch sử gần đây</h2>
            <Link to="/bookings" className="link">Xem tất cả</Link>
          </div>
          {history.length === 0 ? (
            <p className="dv-empty">Chưa có phiên sạc nào. Lượt đầu tiên sẽ hiện ở đây.</p>
          ) : (
            <table className="dv-tbl">
              <thead>
                <tr>
                  <th scope="col">Trạm</th>
                  <th scope="col" className="dv-tbl__opt">Ngày</th>
                  <th scope="col" className="dv-tbl__opt dv-tbl__num">Điện</th>
                  <th scope="col" className="dv-tbl__num">Tiền</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {history.map((s, idx) => {
                  const w = where(s.portId);
                  const tone = s.paymentStatus === 'unpaid' ? 'debt' : 'paid';
                  const when = dayLabel(new Date(s.endedAt), now);
                  return (
                    <tr key={s.id} className="dv-hist__item keep-motion" style={{ '--i': idx }}>
                      <td>
                        <b>{w?.station.name ?? `Cổng #${s.portId}`}</b>
                        <small className="dv-tbl__sub">{when} · {kwh(s.energyKwh)} kWh</small>
                      </td>
                      <td className="dv-tbl__opt">{when}</td>
                      <td className="dv-tbl__opt dv-tbl__num">{kwh(s.energyKwh)} kWh</td>
                      <td className="dv-tbl__num"><b>{vnd(s.cost)}</b></td>
                      <td><span className={`dv-tag dv-tag--${tone}`}>{tone === 'debt' ? 'Còn nợ' : 'Đã trả'}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {/* Chừa chỗ cho phần hiển thị toàn bộ lịch sử (làm sau) */}
        <div className="dv-hist-slot" aria-hidden="true" />
      </div>
      <ChatAssistant />
      <DemoBar onChange={() => { setConfirmCancel(false); load().catch(() => {}); }} />
    </div>
  );
}
