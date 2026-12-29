import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Mascot from '../components/mascot/Mascot';
import Input from '../components/ui/Input';
import {
  BAND_LABEL,
  bandTime,
  END_REASON_TEXT,
  FALLBACK_CONFIG,
  IDLE_FEE_REASONS,
  OPEN_STATES,
  cancelBooking,
  estimateCharge,
  findActiveHold,
  findOpenSession,
  getConfigOrDefault,
  getMyBookings,
  getMySessions,
  getPortByCode,
  getWallet,
  idleFeeCutoff,
  idleGraceLeftMs,
  laterSession,
  runningCost,
  startSession,
  stopSession,
  useLiveSession,
} from '../api/charging';
import { useSocketEvent, useSocketResync } from '../api/socket';
import { isReserved, portState } from '../utils/portState';
import '../styles/driver.css';
import '../styles/charge.css';

// Trang sạc mở từ QR trên trụ: chọn số tiền, bắt đầu, theo dõi tới khi xong (docs/LUONG_NGHIEP_VU.md mục 5, 6)

const MIN_AMOUNT = 1000;
const QUICK_AMOUNTS = [20000, 50000, 100000, 200000];

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const money = (n) => (n == null ? '—' : vnd(n));
const kwh3 = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const pad = (n) => String(n).padStart(2, '0');
const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
};
const vnTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const hhmm = (t) => vnTime.format(new Date(t));

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useLayoutEffect(() => {
    if (!active) return undefined;
    // now đang là giờ lúc mở trang, lấy lại trước khi vẽ để đếm ngược không bị lệch
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function startErrorText(err) {
  switch (err.code) {
    case 'PORT_UNAVAILABLE': return 'Trụ đang bận hoặc tạm ngưng, hãy chọn trụ khác';
    case 'PORT_RESERVED': return 'Trụ đang được người khác giữ, hãy chọn trụ khác';
    case 'STATION_NOT_OPERATIONAL': return 'Trạm đã ngừng hoạt động';
    case 'SESSION_ACTION_NOT_ALLOWED': return 'Bạn đang có phiên sạc khác';
    case 'VALIDATION_ERROR': return err.message;
    default: return 'Không bắt đầu được, hãy thử lại';
  }
}

const GOOD_ENDS = ['energy_limit', 'user_stop', 'vehicle_full', 'unplugged'];
const FAULT_ENDS = ['over_temp', 'device_fault', 'lost_signal', 'offline_timeout', 'device_restart'];

function mascotProps({ state, endReason }, lost) {
  switch (state) {
    case 'starting': return { pose: 'thinking', busy: !lost };
    case 'charging': return { pose: 'hello', busy: !lost };
    case 'finished': return { pose: 'hello' };
    case 'cancelled': return { pose: 'oops', still: true };
    default:
      if (GOOD_ENDS.includes(endReason)) return { pose: 'found' };
      if (FAULT_ENDS.includes(endReason)) return { pose: 'oops', still: true };
      return { pose: 'hello', still: true };
  }
}

// Phiên có thể đóng khi súng còn cắm: server chốt thẳng lúc đang sạc (finishedAt trùng endedAt), hoặc trụ lỗi,
// mất mạng trong lúc chờ rút. Mạch vừa khởi động lại thì luôn báo idle nên không tin được là đã rút.
function mayStillBePlugged({ endReason, finishedAt, endedAt }, port, seenUnplugged) {
  if (endReason === 'device_restart') return true;
  if (endReason === 'unplugged' || seenUnplugged) return false;
  return finishedAt === endedAt || !port.online || port.status !== 'idle';
}

const STEP_OF = { starting: 1, charging: 2, finished: 3, closed: -1, cancelled: -1 };

// Cột phụ bên phải (điện thoại: nằm dưới thẻ chính): giá theo giờ của trụ và các bước sạc
function ChargeInfo({ port, prices, config, state }) {
  const step = state ? STEP_OF[state] : 0;
  const hoursOf = (band) => config.priceBands.filter((b) => b.band === band).map(bandTime).join(', ') || 'Các giờ còn lại';
  const steps = [
    'Chọn số tiền rồi bấm "Bắt đầu sạc".',
    'Cắm súng vào xe, chậm nhất 2 phút sau khi bấm.',
    'Trụ tự dừng khi đủ số tiền đã chọn. Muốn dừng sớm thì bấm "Dừng", chỉ trả phần điện đã sạc.',
    `Rút súng trong ${config.idleGraceMinutes} phút sau khi sạc xong. Quá giờ tính phí chiếm chỗ ${vnd(config.idleFeePerMin)}/phút, tối đa ${vnd(config.idleFeeCap)}.`,
  ];
  return (
    <aside className="ch-info">
      {prices && config.priceBands.length > 0 && (
        <section className="dv-card" aria-labelledby="ch-price-h">
          <h2 id="ch-price-h" className="dv-h2">Giá điện tại trụ này</h2>
          <ul className="ch-prices">
            {['offPeak', 'normal', 'peak'].map((band) => {
              const active = prices[band] === port.pricePerKwh;
              return (
                <li key={band} className={active ? 'is-now' : undefined}>
                  <span>
                    <strong>{BAND_LABEL[band]}</strong>
                    {active && <span className="dv-chip dv-chip--free">Đang áp dụng</span>}
                    <small>{hoursOf(band)}</small>
                  </span>
                  <b>{vnd(prices[band])}/kWh</b>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="dv-card" aria-labelledby="ch-steps-h">
        <h2 id="ch-steps-h" className="dv-h2">Các bước sạc</h2>
        <ol className="ch-steps">
          {steps.map((text, i) => (
            <li key={text} aria-current={i === step ? 'step' : undefined}>{text}</li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

function SessionCard({ session, config, lost, feeCutoff, remindUnplug, onStop, stopping, stopError, onReset }) {
  const now = useNow(session.state === 'finished');
  const reason = END_REASON_TEXT[session.endReason] ?? '—';
  // charging và finished cùng tư thế hello: phải có key thì sang finished mới vẫy lại
  const mascot = <Mascot key={session.state} size={128} flush {...mascotProps(session, lost)} />;

  switch (session.state) {
    case 'starting':
      return (
        <section className="dv-hero dv-hero--charging" aria-live="polite">
          {mascot}
          <p className="dv-hero__lead">Đang khởi động trụ…</p>
          <p className="dv-hero__note">Hãy cắm súng nếu chưa cắm</p>
          {stopError && <p className="form-error dv-error" role="alert">{stopError}</p>}
          <div className="dv-hero__actions">
            <button type="button" className="btn dv-cta" disabled={stopping} aria-busy={stopping || undefined} onClick={onStop}>Dừng</button>
          </div>
        </section>
      );
    case 'charging': {
      const cost = runningCost(session);
      // Giá tăng giữa phiên thì hết tiền trước khi đủ kWh, nên lấy bên nào đầy hơn
      const pct = Math.min(100, Math.max(session.energyKwh / session.maxEnergyKwh || 0, cost / session.amountLimit || 0) * 100);
      const stopRequested = !!session.stopRequestedAt;
      return (
        <section className="dv-hero dv-hero--charging" aria-live="polite">
          {mascot}
          <div className="dv-figure">
            <span className="dv-figure__num">{kwh3(session.energyKwh)}</span>
            <span className="dv-figure__unit">/ {kwh3(session.maxEnergyKwh)} kWh</span>
          </div>
          <p className="dv-hero__lead">
            Tạm tính {vnd(cost)} / {money(session.amountLimit)}
          </p>
          <div className="ch-bar" role="img" aria-label={`${Math.round(pct)}%`}>
            <i style={{ width: `${pct}%` }} />
          </div>
          {stopError && <p className="form-error dv-error" role="alert">{stopError}</p>}
          <div className="dv-hero__actions">
            <button
              type="button"
              className="btn dv-cta"
              disabled={stopRequested || stopping}
              aria-busy={stopping || undefined}
              onClick={onStop}
            >
              {stopRequested ? 'Đang dừng…' : 'Dừng'}
            </button>
          </div>
        </section>
      );
    }
    case 'finished': {
      let idleLine = 'Không tính phí chiếm chỗ';
      let counting = false;
      if (IDLE_FEE_REASONS.includes(session.endReason) && session.finishedAt) {
        const left = idleGraceLeftMs(session, feeCutoff ?? now, config.idleGraceMinutes);
        counting = left > 0 && !feeCutoff;
        if (left > 0 && feeCutoff) {
          idleLine = 'Trụ mất kết nối, chưa tính phí chiếm chỗ';
        } else if (counting) {
          idleLine = `Sau ${mmss(left)} sẽ tính phí chiếm chỗ ${vnd(config.idleFeePerMin)}/phút`;
        } else {
          const fee = Math.min(Math.floor(-left / 60000) * config.idleFeePerMin, config.idleFeeCap);
          idleLine = feeCutoff
            ? `Trụ mất kết nối, phí chiếm chỗ tạm tính ${vnd(fee)} (tới ${hhmm(feeCutoff)})`
            : `Đang tính phí chiếm chỗ: ${vnd(fee)} (tối đa ${vnd(config.idleFeeCap)})`;
        }
      }
      return (
        <section className="dv-hero dv-hero--ready" aria-live="polite">
          {mascot}
          <p className="dv-hero__lead">Đã dừng sạc</p>
          <p className="dv-hero__note">{reason}</p>
          <p className="dv-hero__lead">Đã trừ {money(session.energyCost)}</p>
          <p className="dv-hero__note">Hãy rút súng khỏi xe</p>
          {/* Cả thẻ là vùng aria-live: không tắt ở dòng đếm ngược thì trình đọc màn hình đọc lại mỗi giây */}
          <p className="dv-hero__heads-up" role={counting ? 'timer' : undefined} aria-live={counting ? 'off' : undefined}>{idleLine}</p>
        </section>
      );
    }
    case 'cancelled':
      return (
        <section className="dv-hero dv-hero--debt" aria-live="polite">
          {mascot}
          <p className="dv-hero__lead">Chưa sạc được</p>
          <p className="dv-hero__note">{reason}</p>
          <p className="dv-hero__note">Không trừ tiền.</p>
          <div className="dv-hero__actions">
            <button type="button" className="btn btn--primary dv-cta" onClick={onReset}>Thử lại</button>
            <Link to="/sac" className="btn dv-cta">Chọn trụ khác</Link>
          </div>
        </section>
      );
    case 'closed':
      return (
        <section className="dv-hero dv-hero--ready" aria-live="polite">
          {mascot}
          <p className="dv-hero__lead">Hoàn tất</p>
          <p className="dv-hero__note">{reason}</p>
          {remindUnplug && <p className="dv-hero__note">Hãy rút súng khỏi xe</p>}
          <dl className="dv-facts">
            <div><dt>Điện năng</dt><dd>{kwh3(session.energyKwh)} kWh</dd></div>
            {session.energyBands.length > 1 && session.energyBands.map((b) => (
              <div key={b.band}><dt>Giờ {BAND_LABEL[b.band].toLowerCase()} ({vnd(b.pricePerKwh)}/kWh)</dt><dd>{vnd(b.cost)}</dd></div>
            ))}
            <div><dt>Tiền điện</dt><dd>{money(session.energyCost)}</dd></div>
            {Number(session.idleFee) > 0 && (
              <div><dt>Phí chiếm chỗ ({session.idleMinutes ?? '—'} phút)</dt><dd>{vnd(session.idleFee)}</dd></div>
            )}
            <div><dt>Tổng</dt><dd>{money(session.cost)}</dd></div>
          </dl>
          <div className="dv-hero__actions">
            <button type="button" className="btn btn--primary dv-cta" onClick={onReset}>Xong</button>
            <Link to="/lich-su" className="btn dv-cta">Xem lịch sử</Link>
          </div>
        </section>
      );
    default:
      return null;
  }
}

export default function ChargePage() {
  const { code: rawCode = '' } = useParams();
  const code = rawCode.toUpperCase();

  const [data, setData] = useState(null); // { port, station, wallet, sessions, bookings }; bookings null là chưa tải được
  const [config, setConfig] = useState(FALLBACK_CONFIG);
  const [loadError, setLoadError] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [amount, setAmount] = useState(String(FALLBACK_CONFIG.defaultAmountLimit));
  const [customAmount, setCustomAmount] = useState(false); // đã bấm "Khác" để tự nhập
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState(null); // ApiError
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState('');
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState('');
  const [unpluggedId, setUnpluggedId] = useState(null); // phiên mà trụ đã báo rút súng
  // Vẽ lại mỗi giây khi trụ đang có người giữ, để hết giờ là mở khoá ngay cả khi mất WebSocket
  useNow(Boolean(data?.port.reservedUntil));

  // Lượt tải cũ về sau khi đã bấm sạc hoặc đã có lượt tải mới thì bỏ, không thì nó xoá mất thẻ phiên đang chạy
  const loadSeq = useRef(0);
  const amountFilled = useRef(false); // chỉ điền sẵn một lần, tải lại sau đó không đè số người dùng đã gõ

  const load = useCallback(async () => {
    loadSeq.current += 1;
    const seq = loadSeq.current;
    setLoadError(null);
    try {
      const [byCode, wallet, sessions, cfg, bookings] = await Promise.all([
        getPortByCode(code), getWallet(), getMySessions(), getConfigOrDefault(), getMyBookings().catch(() => null),
      ]);
      if (seq !== loadSeq.current) return;
      setConfig(cfg);
      if (!amountFilled.current) {
        amountFilled.current = true;
        setCustomAmount(false);
        setAmount(String(Math.max(MIN_AMOUNT, Math.min(Number(wallet.balance) || 0, cfg.defaultAmountLimit))));
      }
      setData({ port: byCode.port, station: byCode.station, wallet, sessions, bookings });
      const current = findOpenSession(sessions);
      setActiveId(current && current.portCode === code ? current.id : null);
    } catch (err) {
      if (seq === loadSeq.current) setLoadError(err);
    }
  }, [code]);

  useEffect(() => {
    amountFilled.current = false;
    load();
  }, [load]);

  const { session: live, setSession, refresh, syncedAt, lost } = useLiveSession(activeId);
  const session = live?.id === activeId ? live : null;

  // Đang chờ khởi động mà idle thì mới chỉ là chưa cắm súng
  function noteUnplugged({ status, online }) {
    if (session && session.state !== 'starting' && online && status === 'idle') setUnpluggedId(session.id);
  }

  function readPort() {
    getPortByCode(code)
      .then(({ port }) => {
        noteUnplugged(port);
        setData((d) => (d?.port.id === port.id ? { ...d, port } : d));
      })
      .catch(() => {});
  }

  // Tới theo từng bản tin của trụ (≤ 10 giây/lần) nên chỉ ghi khi có đổi, không tải lại
  useSocketEvent('port:update', ({ portId, status, serviceStatus, online, recordedAt }) => {
    if (!data || portId !== data.port.id) return;
    noteUnplugged({ status, online });
    const { port } = data;
    if (port.status === status && port.serviceStatus === serviceStatus && port.online === online) return;
    setData((d) => ({ ...d, port: { ...d.port, status, serviceStatus, online, lastSeenAt: recordedAt } }));
    setStartError((err) => (err?.code === 'PORT_UNAVAILABLE' ? null : err));
    // recordedAt lúc này là giờ server phát hiện, trễ hơn bản tin cuối ít nhất 60 giây
    if (port.online && !online) readPort();
  });

  // Đang mở thẻ phiên thì chỉ đọc lại cổng: load() gỡ mất thẻ của phiên vừa đóng
  useSocketResync(() => {
    if (!activeId) {
      load();
      return;
    }
    readPort();
  });

  // Phiên bắt đầu hoặc kết thúc ở máy khác cùng tài khoản
  useSocketEvent('session:update', (s) => {
    if (!data || activeId) return;
    const known = findOpenSession(data.sessions);
    if (!OPEN_STATES.includes(s.state)) {
      if (known?.id === s.id) load();
    } else if (s.portCode === code) {
      loadSeq.current += 1;
      setActiveId(s.id);
      setSession(s);
    } else if (known?.id !== s.id) {
      setData((d) => ({ ...d, sessions: [s, ...d.sessions] }));
    }
  });

  // Lượt giữ đổi thì nút Bắt đầu phải mở/khoá theo ngay
  useSocketEvent('port:hold', ({ portId }) => {
    if (!data || activeId) return;
    if (portId === data.port.id || portId === findActiveHold(data.bookings ?? [])?.portId) {
      setStartError((err) => (err?.code === 'PORT_RESERVED' ? null : err));
      setHoldError('');
      load();
    }
  });

  // Trang mở qua mốc đổi giá thì tải lại giá. Cộng 5 giây phòng đồng hồ máy chạy nhanh hơn server.
  const nextPriceAt = data?.port.nextPrice?.from;
  useEffect(() => {
    if (!nextPriceAt || activeId) return undefined;
    const t = setTimeout(load, Math.max(0, new Date(nextPriceAt).getTime() - Date.now()) + 5000);
    return () => clearTimeout(t);
  }, [data, nextPriceAt, activeId, load]);

  async function reloadSessions() {
    const sessions = await getMySessions().catch(() => null);
    if (sessions) setData((d) => ({ ...d, sessions }));
  }

  async function start() {
    setStartError(null);
    if (!Number.isInteger(Number(amount))) {
      setStartError({ code: 'VALIDATION_ERROR', message: 'Số tiền phải là số nguyên' });
      return;
    }
    setBusy(true);
    try {
      const s = await startSession(code, Number(amount));
      loadSeq.current += 1;
      setActiveId(s.id);
      setSession((prev) => laterSession(prev, s)); // session:update có thể đã tới trước
    } catch (err) {
      setStartError(err);
      if (err.code === 'SESSION_ACTION_NOT_ALLOWED') reloadSessions();
      if (err.code === 'PORT_RESERVED' || err.code === 'PORT_UNAVAILABLE') load();
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    // Lúc trụ còn đang khởi động thì chưa mất gì, dừng luôn
    if (
      session.state === 'charging' &&
      !window.confirm('Dừng sạc? Tiền điện tính tới lúc dừng. Muốn sạc tiếp phải rút súng rồi bắt đầu lại.')
    )
      return;
    setStopError('');
    setStopping(true);
    try {
      const updated = await stopSession(activeId);
      // Phản hồi về muộn, trang đã sang phiên khác thì bỏ
      setSession((prev) => (prev && prev.id !== updated.id ? prev : laterSession(prev, updated)));
    } catch (err) {
      if (err.code === 'SESSION_ACTION_NOT_ALLOWED') refresh();
      else setStopError(err.message);
    } finally {
      setStopping(false);
    }
  }

  // Đã tự chọn số tiền thì lượt tải đang chạy không điền đè lên nữa
  function pickAmount(value) {
    amountFilled.current = true;
    setAmount(value);
  }

  // "Thử lại" / "Xong": quay về form với số dư và trạng thái cổng mới
  function reset() {
    if (session?.state === 'closed') amountFilled.current = false; // phiên vừa trừ tiền, chọn sẵn lại theo số dư còn lại
    setActiveId(null);
    setStartError(null);
    load();
  }

  if (loadError?.code === 'NOT_FOUND') {
    return (
      <div className="dv ch-page">
        <section className="dv-hero dv-hero--light" role="alert">
          <Mascot pose="thinking" size={128} flush />
          <p className="dv-hero__lead">Không tìm thấy mã cổng {code}.</p>
          <div className="dv-hero__actions">
            <Link to="/sac" className="btn btn--primary dv-cta">Nhập lại mã</Link>
          </div>
        </section>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div className="dv ch-page">
        <section className="dv-hero dv-hero--light" role="alert">
          <Mascot pose="oops" size={128} flush />
          <p className="dv-eyebrow">Không tải được dữ liệu</p>
          <p className="dv-hero__lead">{loadError.message}</p>
          <button type="button" className="btn btn--primary" onClick={load}>Thử lại</button>
        </section>
      </div>
    );
  }

  if (!data || (activeId && !session)) {
    return (
      <div className="dv ch-page" aria-busy="true">
        <p className="visually-hidden" role="status">Đang tải trang sạc…</p>
        <div className="dv-skel dv-skel--hero" />
      </div>
    );
  }

  const { port, station, wallet, sessions } = data;
  const current = findOpenSession(sessions);
  const head = (
    <header className="dv-head">
      <p className="dv-hello">{port.code}</p>
      <h1 className="dv-title">{station?.name ?? '—'}</h1>
    </header>
  );

  if (session) {
    return (
      <div className="dv ch-page">
        {head}
        {lost && syncedAt && OPEN_STATES.includes(session.state) ? (
          <p className="dv-hero__heads-up" role="status">Mất kết nối, đang nối lại. Số liệu lúc {hhmm(syncedAt)}.</p>
        ) : (
          session.state === 'charging' && !port.online && (
            <p className="dv-hero__heads-up" role="status">Trụ mất kết nối, số liệu tạm dừng</p>
          )
        )}
        <div className="ch-cols">
          <SessionCard
            session={session}
            config={config}
            lost={lost || !port.online}
            feeCutoff={idleFeeCutoff(port)}
            remindUnplug={mayStillBePlugged(session, port, unpluggedId === session.id)}
            onStop={stop}
            stopping={stopping}
            stopError={stopError}
            onReset={reset}
          />
          <ChargeInfo port={port} prices={session.prices ?? port.prices} config={config} state={session.state} />
        </div>
      </div>
    );
  }

  if (current && current.portCode !== code) {
    return (
      <div className="dv ch-page">
        {head}
        <section className="dv-hero dv-hero--light" role="status">
          <p className="dv-hero__lead">Bạn đang có phiên ở trụ {current.portCode}</p>
          <div className="dv-hero__actions">
            <Link to={`/sac/${current.portCode}`} className="btn btn--primary dv-cta">{current.portCode}</Link>
          </div>
        </section>
      </div>
    );
  }

  const myHold = findActiveHold(data.bookings ?? []);
  const mine = myHold?.portId === port.id;
  // Chưa biết lượt giữ của mình thì không khoá nút: có thể chính mình đang giữ, server vẫn chặn khi bấm
  const heldByOther = data.bookings !== null && isReserved(port) && !mine;

  async function cancelHold() {
    setHoldError('');
    setHoldBusy(true);
    try {
      await cancelBooking(myHold.id);
      await load();
    } catch (err) {
      setHoldError(err.message);
      load();
    } finally {
      setHoldBusy(false);
    }
  }

  const ps = portState(port);
  const balance = Number(wallet.balance) || 0;
  const amountNum = Number(amount) || 0;
  const tooSmall = amountNum < MIN_AMOUNT;
  // Số dư ít thì số điền sẵn không trùng nút nào, cũng tính là tự nhập
  const isCustom = customAmount || !QUICK_AMOUNTS.includes(amountNum);
  const used = Math.min(amountNum, balance);
  const est = estimateCharge(used, port.pricePerKwh, port.maxPowerKw);
  const portBlocked = ps.tone === 'down' || port.status === 'charging' || port.status === 'finished' || heldByOther;
  const back = `/sac/${code}`;
  const lowBalance = startError?.code === 'INSUFFICIENT_BALANCE' ? startError.details ?? {} : null;
  // Dưới mức tối thiểu thì server chắc chắn từ chối: báo trước, khoá nút thay vì ước tính theo số dư 0đ
  const minBalance = config.minBalance;
  const belowMin = balance < minBalance;
  const minTopup = Math.max(minBalance, minBalance - balance);

  return (
    <div className="dv ch-page">
      {head}
      <div className="ch-cols">
        <section className="dv-hero dv-hero--light" aria-labelledby="ch-port-h">
          <div className="dv-hero__top">
            <p id="ch-port-h" className="dv-eyebrow ch-eyebrow--units">
              Công suất tối đa {port.maxPowerKw ?? '—'} kW · {port.pricePerKwh == null ? '—' : vnd(port.pricePerKwh)}/kWh
            </p>
            <p className={`dv-chip dv-chip--${ps.tone}`}>{ps.text}</p>
          </div>
          {port.nextPrice && (
            <p className="dv-hero__note">Từ {hhmm(port.nextPrice.from)} giá {vnd(port.nextPrice.pricePerKwh)}/kWh, điện sạc sau giờ đó tính giá mới</p>
          )}
          <div className="dv-hero__note ch-line">
            <span>Số dư: {vnd(balance)}</span>
            <Link to={`/vi?from=${back}`} className="btn btn--sm">Nạp tiền</Link>
          </div>
          {heldByOther ? (
            <p className="dv-hero__heads-up" role="status">Trụ đang được người khác giữ đến {hhmm(port.reservedUntil)}, hãy chọn trụ khác</p>
          ) : mine ? (
            <div className="dv-hero__note ch-line">
              <span>Bạn đang giữ trụ này đến {hhmm(myHold.endTime)}</span>
              <button type="button" className="btn btn--sm" disabled={holdBusy} aria-busy={holdBusy || undefined} onClick={cancelHold}>Huỷ giữ</button>
            </div>
          ) : (
            myHold && <p className="dv-hero__note">Bạn đang giữ trụ {myHold.portCode}. Bắt đầu sạc ở đây thì lượt giữ đó tự huỷ.</p>
          )}
          {holdError && <p className="form-error dv-error" role="alert">{holdError}</p>}

          {lowBalance ? (
            <div className="dv-confirm" role="alert">
              <p className="dv-hero__lead">Số dư dưới {vnd(lowBalance.minBalance ?? config.minBalance)}</p>
              <p className="dv-hero__note">Cần nạp ít nhất {money(lowBalance.minTopup)}</p>
              <div className="dv-confirm__actions">
                <Link to={`/vi?amount=${lowBalance.minTopup ?? ''}&from=${back}`} className="btn btn--primary">Nạp tiền</Link>
              </div>
            </div>
          ) : belowMin ? (
            <div className="dv-confirm" role="status">
              <p className="dv-hero__lead">Cần tối thiểu {vnd(minBalance)} để bắt đầu sạc</p>
              <div className="dv-confirm__actions">
                <Link to={`/vi?amount=${minTopup}&from=${back}`} className="btn btn--primary">Nạp tiền</Link>
              </div>
            </div>
          ) : (
            startError && !(heldByOther && startError.code === 'PORT_RESERVED') && <p className="form-error dv-error" role="alert">{startErrorText(startError)}</p>
          )}

          <div className="ch-quick">
            {QUICK_AMOUNTS.map((v) => (
              <button
                key={v}
                type="button"
                className={`btn btn--sm${!isCustom && amountNum === v ? ' btn--primary' : ''}`}
                aria-pressed={!isCustom && amountNum === v}
                onClick={() => {
                  setCustomAmount(false);
                  pickAmount(String(v));
                }}
              >
                {vnd(v)}
              </button>
            ))}
            <button
              type="button"
              className={`btn btn--sm${isCustom ? ' btn--primary' : ''}`}
              aria-pressed={isCustom}
              onClick={() => {
                if (isCustom) return;
                setCustomAmount(true);
                pickAmount('');
              }}
            >
              Khác
            </button>
          </div>
          {isCustom && (
            <Input
              id="charge-amount"
              label="Số tiền sạc (đ)"
              inputMode="numeric"
              autoComplete="off"
              autoFocus={customAmount}
              placeholder="Vd: 162.500"
              value={amount && amountNum.toLocaleString('vi-VN')}
              // Ô chữ chứ không phải ô số: gõ "162.500" vào ô số thì trình duyệt hiểu là 162,5
              onChange={(e) => {
              setCustomAmount(true); // gõ trúng số của nút có sẵn cũng không ẩn ô
              pickAmount(e.target.value.replace(/\D/g, '').slice(0, 9));
            }}
              error={amount && tooSmall ? 'Tối thiểu 1.000đ' : ''}
            />
          )}
          {!belowMin && !tooSmall && (
            <>
              <p className="dv-hero__note">
                ≈ {kwh3(est.kwh)} kWh, khoảng {Number.isFinite(est.minutes) ? est.minutes : '—'} phút (ước tính: xe có thể nhận ít hơn công suất trụ, gần đầy pin sẽ chậm lại)
              </p>
              {amountNum > balance && <p className="dv-hero__heads-up">Số dư chỉ đủ {vnd(used)}, trụ sẽ dừng ở mức này</p>}
            </>
          )}
          <p className="dv-hero__note">Cắm súng vào xe trước, hoặc trong vòng 2 phút sau khi bấm</p>
          <div className="dv-hero__actions">
            <button type="button" className="btn btn--primary dv-cta" disabled={portBlocked || tooSmall || belowMin || busy} aria-busy={busy || undefined} onClick={start}>
              Bắt đầu sạc
            </button>
          </div>
        </section>
        <ChargeInfo port={port} prices={port.prices} config={config} />
      </div>
    </div>
  );
}
