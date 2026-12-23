import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  END_REASON_LABEL,
  END_REASON_TEXT,
  IDLE_FEE_REASONS,
  cancelBooking,
  findActiveHold,
  findOpenSession,
  getMyBookings,
  getMySessions,
  getWallet,
  idleGraceLeftMs,
  runningCost,
} from '../api/charging';
import { useSocketEvent, useSocketResync } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import ChatAssistant from '../components/assistant/ChatAssistant';
import '../styles/driver.css';

// Trang chủ tài xế (luồng sạc bằng ví): một thẻ lớn nói "việc cần làm lúc này".
// Thứ tự ưu tiên: đang sạc > chờ rút súng > đang giữ trụ > số dư thấp > chưa có gì.

const MIN_BALANCE = 20000;
const IDLE_GRACE_MINUTES = 15;
const IDLE_FEE_PER_MIN = 1000;
const IDLE_FEE_CAP = 100000;
const ALERTS_SHOWN = 3;
const RECENT_SHOWN = 3;

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const kwh = (n) => (Number(n) || 0).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const pad = (n) => String(n).padStart(2, '0');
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

const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
};

// Tên gọi: tiếng Việt lấy chữ cuối ("Nguyễn Văn An" → "An")
const firstName = (name = '') => name.trim().split(/\s+/).pop() || 'bạn';

// Đồng hồ chung của trang, nhảy mỗi giây chỉ khi cần đếm giây
function useNow(stepMs) {
  const [now, setNow] = useState(() => new Date());
  useLayoutEffect(() => {
    // Đổi nhịp thì mốc cũ có thể trễ tới 30 giây, lấy lại giờ trước khi vẽ
    setNow(new Date());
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


// Dòng phí chiếm chỗ, cùng cách tính với thẻ "finished" ở trang sạc
function idleLine(session, now) {
  if (!IDLE_FEE_REASONS.includes(session.endReason) || !session.finishedAt) return 'Không tính phí chiếm chỗ';
  const left = idleGraceLeftMs(session, now.getTime(), IDLE_GRACE_MINUTES);
  if (left > 0) return `Sau ${mmss(left)} sẽ tính phí chiếm chỗ ${vnd(IDLE_FEE_PER_MIN)}/phút`;
  const fee = Math.min(Math.floor(-left / 60000) * IDLE_FEE_PER_MIN, IDLE_FEE_CAP);
  return `Đang tính phí chiếm chỗ: ${vnd(fee)} (tối đa ${vnd(IDLE_FEE_CAP)})`;
}

export default function DriverDashboardPage() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');
  const historyRef = useRef(null);

  const load = useCallback(async () => {
    const [s, w, b] = await Promise.all([getMySessions(), getWallet(), getMyBookings().catch(() => [])]);
    setSessions(s);
    setWallet(w);
    setBookings(b);
    setLoadError('');
  }, []);

  useEffect(() => {
    load().catch((err) => setLoadError(err.message));
  }, [load]);

  useSocketResync(() => load().catch(() => {}));

  useSocketEvent('session:update', (session) => {
    if (session.userId !== user?.id) return;
    setSessions((list) => [session, ...(list ?? []).filter((s) => s.id !== session.id)]);
  });
  useSocketEvent('wallet:update', ({ balance }) => {
    setWallet((w) => (w ? { ...w, balance } : w));
  });
  useSocketEvent('port:hold', () => {
    setHoldError('');
    getMyBookings().then(setBookings).catch(() => {});
  });
  useSocketEvent('alert', (a) => {
    setAlerts((list) => [{ ...a, at: Date.now() }, ...list].slice(0, ALERTS_SHOWN));
  });

  const ready = sessions !== null && wallet !== null;
  const open = ready ? findOpenSession(sessions) : null;
  const hold = findActiveHold(bookings);
  const balance = Number(wallet?.balance) || 0;
  let kind = 'none';
  if (open && (open.state === 'starting' || open.state === 'charging')) kind = 'charging';
  else if (open?.state === 'finished') kind = 'finished';
  else if (hold) kind = 'held';
  else if (ready && balance < MIN_BALANCE) kind = 'low';

  const now = useNow(kind === 'finished' || kind === 'held' ? 1000 : 30e3);
  useScrollReveal(historyRef, ready ? kind : '');

  async function releaseHold() {
    setHoldError('');
    setHoldBusy(true);
    try {
      const booking = await cancelBooking(hold.id);
      setBookings((list) => list.map((b) => (b.id === booking.id ? booking : b)));
    } catch (err) {
      setHoldError(err.message);
      getMyBookings().then(setBookings).catch(() => {});
    } finally {
      setHoldBusy(false);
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

  const recent = sessions
    .filter((s) => !['starting', 'charging', 'finished'].includes(s.state))
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
    .slice(0, RECENT_SHOWN);

  let title;
  let hero;
  switch (kind) {
    case 'charging': {
      const starting = open.state === 'starting';
      title = starting ? <>Đang khởi động trụ <em>{open.portCode}</em></> : <>Đang sạc ở <em>{open.portCode}</em></>;
      hero = (
        <section className="dv-hero dv-hero--charging" aria-labelledby="dv-hero-h">
          <div className="dv-hero__top">
            <p id="dv-hero-h" className="dv-eyebrow"><span className="dv-live keep-motion" aria-hidden="true" />{open.stationName ?? open.portCode}</p>
          </div>
          {starting ? (
            <p className="dv-hero__lead">Đang khởi động trụ…</p>
          ) : (
            <>
              <div className="dv-figure" aria-live="polite">
                <span className="dv-figure__num">{kwh(open.energyKwh)}</span>
                <span className="dv-figure__unit">kWh</span>
              </div>
              <p className="dv-hero__lead">Tạm tính {vnd(runningCost(open))}</p>
            </>
          )}
          <div className="dv-hero__actions">
            <Link to={`/sac/${open.portCode}`} className="btn btn--primary dv-cta">Mở trang sạc</Link>
          </div>
        </section>
      );
      break;
    }
    case 'finished':
      title = <>Đã dừng sạc, hãy <em>rút súng</em></>;
      hero = (
        <section className="dv-hero dv-hero--ready" aria-labelledby="dv-hero-h">
          <p id="dv-hero-h" className="dv-hero__lead">{END_REASON_TEXT[open.endReason] ?? '—'}</p>
          <p className="dv-hero__heads-up" role="timer">{idleLine(open, now)}</p>
          <div className="dv-hero__actions">
            <Link to={`/sac/${open.portCode}`} className="btn btn--primary dv-cta">Mở trang sạc</Link>
          </div>
        </section>
      );
      break;
    case 'held':
      title = <>Trụ <em>{hold.portCode}</em> đang giữ cho bạn</>;
      hero = (
        <section className="dv-hero dv-hero--ready" aria-labelledby="dv-hero-h">
          <p id="dv-hero-h" className="dv-hero__lead">{hold.stationName}</p>
          <p className="dv-hero__heads-up" role="timer">Còn {mmss(new Date(hold.endTime) - now)}</p>
          <p className="dv-hero__note">Tới nơi, cắm súng rồi bấm Bắt đầu sạc trước khi hết giờ.</p>
          {holdError && <p className="form-error dv-error" role="alert">{holdError}</p>}
          <div className="dv-hero__actions">
            <Link to={`/sac/${hold.portCode}`} className="btn btn--primary dv-cta">Mở trang sạc</Link>
            <button type="button" className="dv-textbtn" disabled={holdBusy} aria-busy={holdBusy || undefined} onClick={releaseHold}>Huỷ giữ trụ</button>
          </div>
        </section>
      );
      break;
    case 'low':
      title = <>Số dư thấp: <em>{vnd(balance)}</em></>;
      hero = (
        <section className="dv-hero dv-hero--debt" aria-labelledby="dv-hero-h">
          <p id="dv-hero-h" className="dv-hero__lead">Cần tối thiểu {vnd(MIN_BALANCE)} để sạc</p>
          <div className="dv-hero__actions">
            <Link to="/vi" className="btn btn--primary dv-cta">Nạp tiền</Link>
          </div>
        </section>
      );
      break;
    default:
      title = <>Quét mã QR trên trụ để <em>bắt đầu sạc</em></>;
      hero = (
        <section className="dv-hero dv-hero--idle" aria-label="Bắt đầu sạc">
          <p className="dv-hero__lead">Mỗi trụ có mã in sẵn, ví dụ ST01-1.</p>
          <p className="dv-hero__note">Quét QR bằng camera điện thoại hoặc nhập mã để mở trang sạc. Ví cần tối thiểu 20.000đ.</p>
          <div className="dv-hero__actions">
            <Link to="/sac" className="btn btn--primary dv-cta">Nhập mã cổng</Link>
            <Link to="/stations" className="link">Tìm trạm</Link>
          </div>
        </section>
      );
  }

  return (
    <div className="dv">
      <header className="dv-head">
        <p className="dv-hello">
          Chào <strong className="dv-hello__name">{firstName(user?.name)}</strong>,
        </p>
        <h1 className="dv-title">{title}</h1>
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

      <div className="dv-grid">
        <div className="dv-main" aria-live="polite">{hero}</div>

        <aside className="dv-side" aria-label="Thông tin thêm">
          <section className="dv-card">
            <p className="dv-card__label">Số dư ví</p>
            <p className="dv-card__big">{vnd(balance)}</p>
            <Link to="/vi" className="link">Ví</Link>
          </section>
        </aside>

        <section ref={historyRef} className="dv-history dv-reveal keep-motion" aria-labelledby="dv-hist-h">
          <div className="dv-history__head">
            <h2 id="dv-hist-h" className="dv-h2">Phiên gần đây</h2>
            <Link to="/lich-su" className="link">Xem tất cả</Link>
          </div>
          {recent.length === 0 ? (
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
                {recent.map((s, idx) => {
                  const when = s.startedAt ? dayLabel(new Date(s.startedAt), now) : '—';
                  const cancelled = s.state === 'cancelled';
                  return (
                    <tr key={s.id} className="dv-hist__item keep-motion" style={{ '--i': idx }}>
                      <td>
                        <b>{s.stationName ?? s.portCode ?? '—'}</b>
                        <small className="dv-tbl__sub">{when} · {kwh(s.energyKwh)} kWh</small>
                      </td>
                      <td className="dv-tbl__opt">{when}</td>
                      <td className="dv-tbl__opt dv-tbl__num">{kwh(s.energyKwh)} kWh</td>
                      <td className="dv-tbl__num">{cancelled ? 'Không trừ tiền' : <b>{vnd(s.cost)}</b>}</td>
                      <td><span className={`dv-tag ${cancelled ? 'dv-tag--debt' : 'dv-tag--paid'}`}>{END_REASON_LABEL[s.endReason] ?? '—'}</span></td>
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
    </div>
  );
}
