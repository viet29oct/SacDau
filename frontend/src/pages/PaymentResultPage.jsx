import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { getWallet } from '../api/charging';
import { useSocketEvent } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import SiteBar from '../components/SiteBar';
import { recallPayment } from '../utils/lastPayment';
import '../styles/payment.css';

// Backend chuyển về đây sau /payments/vnpay-return (docs/contracts.md mục 4).
// Query string do người dùng sửa được, nên trạng thái thật luôn hỏi lại backend.
// Tiền được xác nhận khi VNPay gọi IPN; IPN có thể tới sau vài giây nên trang hỏi lại vài lần.
const POLL_MS = 4000;
const POLL_MAX = 15;
const LOOKUP_LIMIT = 5;

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const pad = (n) => String(n).padStart(2, '0');
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const day = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;

// Tìm khoản tiền khớp txnRef: thử khoản tiền phiên vừa mở trước, rồi tới các khoản cọc gần nhất
async function findPayment(txnRef) {
  const hint = recallPayment();
  if (hint?.paymentId) {
    const payment = await api.get(`/payments/${hint.paymentId}`).catch(() => null);
    if (payment?.vnpayTxnRef === txnRef) {
      const sessions = await api.get('/sessions/me').catch(() => []);
      return { payment, session: sessions.find((s) => s.id === payment.chargingSessionId) ?? null };
    }
  }
  const bookings = await api.get('/bookings/me');
  const candidates = bookings
    .filter((b) => b.depositPaymentId)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, LOOKUP_LIMIT);
  for (const booking of candidates) {
    const payment = await api.get(`/payments/${booking.depositPaymentId}`);
    if (payment.vnpayTxnRef !== txnRef) continue;
    // Lượt đặt đọc ở trên có thể cũ hơn khoản tiền (IPN tới giữa hai lần gọi): đọc lại để có mã check-in
    if (payment.status === 'success' && !booking.checkInCode) {
      const fresh = (await api.get('/bookings/me')).find((x) => x.id === booking.id);
      return { payment, booking: fresh ?? booking };
    }
    return { payment, booking };
  }
  return null;
}

// Gộp kết quả backend (ưu tiên) và query string thành một trong các tình trạng hiển thị
function resolveView({ kind, check, user, authLoading }) {
  if (kind === 'invalid') return 'invalid';
  if (kind === 'none') return 'none';
  if (authLoading) return 'checking';
  if (!user) return 'login';
  if (check.phase === 'idle' || check.phase === 'loading') return 'checking';
  if (check.phase === 'error') return 'error';
  if (check.phase === 'notfound') return kind === 'failed' ? 'failed' : 'notfound';
  const { payment, booking } = check;
  if (payment.refundStatus === 'refunded') return 'refunded';
  if (payment.refundStatus === 'due') return 'refundDue';
  if (payment.status === 'success') return booking ? 'depositOk' : 'sessionOk';
  if (booking?.cancelReason === 'payment_timeout') return 'timeout';
  if (payment.status === 'failed') return 'failed';
  return check.gaveUp ? 'slow' : 'waiting';
}

// tone: ok | wait | bad | info
const COPY = {
  checking: { tone: 'wait', title: 'Đang kiểm tra với VNPay…', lead: 'Thường chỉ mất vài giây.' },
  waiting: { tone: 'wait', title: 'Đang chờ VNPay xác nhận…', lead: 'VNPay đã báo về, hệ thống đang đợi thông báo chính thức. Bạn không cần làm gì thêm.' },
  slow: { tone: 'wait', title: 'VNPay xác nhận chậm hơn thường lệ.', lead: 'Nếu tiền đã bị trừ, hệ thống vẫn ghi nhận khi VNPay báo về. Lượt chờ cọc tự huỷ sau 5 phút giữ chỗ và tiền tới muộn sẽ được hoàn.' },
  depositOk: { tone: 'ok', title: 'Đã giữ chỗ cho bạn.', lead: 'Tiền cọc đã được xác nhận. Đưa mã check-in dưới đây cho quản lý trạm khi tới nơi.' },
  sessionOk: { tone: 'ok', title: 'Đã thanh toán xong.', lead: 'Cảm ơn bạn. Bạn có thể đặt lượt sạc tiếp theo.' },
  failed: { tone: 'bad', title: 'Thanh toán chưa thành công.', lead: 'Tiền chưa bị trừ, hoặc nếu đã trừ thì VNPay sẽ hoàn lại theo quy định của ngân hàng.' },
  timeout: { tone: 'bad', title: 'Hết 5 phút giữ chỗ.', lead: 'Chỗ đã được nhả cho người khác. Nếu tiền đã bị trừ, khoản cọc sẽ được hoàn lại.' },
  refundDue: { tone: 'info', title: 'Khoản này sẽ được hoàn lại.', lead: 'Hệ thống đã ghi nhận tiền, nhưng lượt đặt không còn hiệu lực nên khoản cọc nằm trong danh sách cần hoàn.' },
  refunded: { tone: 'info', title: 'Đã hoàn tiền cho bạn.', lead: 'Khoản này đã được hoàn lại.' },
  invalid: { tone: 'bad', title: 'Không xác minh được kết quả.', lead: 'Dữ liệu VNPay gửi về không khớp chữ ký nên hệ thống không ghi nhận giao dịch này.' },
  notfound: { tone: 'info', title: 'Đã nhận kết quả từ VNPay.', lead: 'Trang này không tra được khoản tiền tương ứng. Trạng thái mới nhất luôn có ở Lịch sử.' },
  error: { tone: 'bad', title: 'Chưa tải được trạng thái thanh toán.', lead: '' },
  login: { tone: 'info', title: 'Đăng nhập để xem kết quả.', lead: 'Kết quả thanh toán chỉ hiện cho chủ tài khoản đã trả.' },
  none: { tone: 'info', title: 'Chưa có kết quả thanh toán.', lead: 'Trang này hiện kết quả sau khi bạn thanh toán qua VNPay.' },
};

function StatusMark({ tone }) {
  return (
    <span className={`pr-mark pr-mark--${tone} keep-motion`} aria-hidden="true">
      {tone === 'ok' && (
        <svg viewBox="0 0 48 48"><path className="pr-mark__stroke keep-motion" d="M14 25l7 7 14-15" /></svg>
      )}
      {tone === 'bad' && (
        <svg viewBox="0 0 48 48"><path className="pr-mark__stroke keep-motion" d="M16 16l16 16M32 16L16 32" /></svg>
      )}
      {tone === 'info' && (
        <svg viewBox="0 0 48 48"><path className="pr-mark__stroke keep-motion" d="M24 22v11M24 15.5v.5" /></svg>
      )}
      {tone === 'wait' && <i className="pr-mark__spin keep-motion" />}
    </span>
  );
}

const TOPUP_POLL_MS = 2000;
const TOPUP_POLL_FOR = 30000;

const TOPUP_COPY = {
  checking: COPY.checking,
  waiting: { tone: 'wait', title: 'Đang chờ VNPay xác nhận…', lead: 'Ví sẽ được cộng ngay khi VNPay báo về. Bạn không cần làm gì thêm.' },
  slow: { tone: 'info', title: 'Chưa nhận được xác nhận từ VNPay.', lead: 'Ví chưa thay đổi. Nếu tiền đã bị trừ, ví vẫn được cộng khi VNPay báo về, bạn có thể xem lại ở trang Ví.' },
  ok: { tone: 'ok', title: 'Nạp tiền thành công', lead: '' },
  failed: { tone: 'bad', title: 'Nạp tiền không thành công, ví chưa bị trừ', lead: '' },
  notfound: { tone: 'info', title: 'Không tra được giao dịch nạp này.', lead: 'Số dư mới nhất luôn có ở trang Ví.' },
  error: { tone: 'bad', title: 'Chưa tải được trạng thái giao dịch.', lead: '' },
  login: COPY.login,
};

// Kết quả nạp ví. status trên URL sửa được nên trạng thái lấy từ /payments/:id (paymentId WalletPage nhớ lúc đi);
// IPN có thể tới sau khi VNPay chuyển về, nên còn pending thì hỏi lại trong 30 giây và nghe wallet:update
function TopupResult({ status, txnRef }) {
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();
  // Đọc một lần lúc mở trang: StrictMode chạy cleanup xoá khoá ngay sau mount, đọc lúc render sẽ mất nút quay lại
  const [back] = useState(() => sessionStorage.getItem('sd_topup_return'));
  const [paymentId] = useState(() => {
    const hint = recallPayment();
    return hint?.purpose === 'wallet_topup' ? hint.paymentId : null;
  });
  const [check, setCheck] = useState({ phase: 'idle' });
  const [balance, setBalance] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!user) return undefined;
    if (!txnRef || !paymentId) {
      setCheck({ phase: 'notfound' });
      return undefined;
    }
    let stopped = false;
    let timer = null;
    const until = Date.now() + TOPUP_POLL_FOR;

    async function run() {
      try {
        const payment = await api.get(`/payments/${paymentId}`);
        if (stopped) return;
        if (payment.vnpayTxnRef !== txnRef) {
          setCheck({ phase: 'notfound' });
          return;
        }
        if (payment.status === 'success') {
          setCheck({ phase: 'ok' });
          getWallet().then((w) => !stopped && setBalance(w.balance)).catch(() => {});
          return;
        }
        // VNPay đã báo thất bại khi chuyển về thì không chờ IPN nữa; IPN chỉ cộng tiền khi trả thật
        if (payment.status === 'failed' || status !== 'success') {
          setCheck({ phase: 'failed' });
          return;
        }
        const gaveUp = Date.now() >= until;
        setCheck({ phase: 'pending', gaveUp });
        if (!gaveUp) timer = setTimeout(run, TOPUP_POLL_MS);
      } catch (err) {
        if (!stopped) setCheck({ phase: 'error', message: err.message ?? 'Không tải được trạng thái thanh toán.' });
      }
    }

    setCheck({ phase: 'loading' });
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [user, txnRef, paymentId, status, retry]);

  useSocketEvent('wallet:update', ({ balance: next, transaction }) => {
    setBalance(next);
    if (transaction?.type === 'topup' && paymentId && transaction.paymentId === paymentId) {
      setCheck((c) => (c.phase === 'pending' || c.phase === 'loading' ? { phase: 'ok' } : c));
    }
  });

  useEffect(() => () => {
    sessionStorage.removeItem('sd_topup_started');
    sessionStorage.removeItem('sd_topup_return');
  }, []);

  let view;
  if (authLoading) view = 'checking';
  else if (!user) view = 'login';
  else if (check.phase === 'idle' || check.phase === 'loading') view = 'checking';
  else if (check.phase === 'pending') view = check.gaveUp ? 'slow' : 'waiting';
  else view = check.phase;
  const copy = TOPUP_COPY[view];

  const backLink = back
    ? <Link to={back} className="btn btn--primary pr-cta">Quay lại trang sạc</Link>
    : <Link to="/vi" className="btn btn--primary pr-cta">Về ví</Link>;
  let primary = backLink;
  let secondary = null;
  if (view === 'login') primary = <Link to="/login" state={{ from: location }} className="btn btn--primary pr-cta">Đăng nhập</Link>;
  else if (view === 'checking' || view === 'waiting') {
    primary = null;
    secondary = back ? <Link to={back} className="pr-link">Quay lại trang sạc</Link> : <Link to="/vi" className="pr-link">Về ví</Link>;
  } else if (view === 'slow' || view === 'error') {
    primary = <button type="button" className="btn btn--primary pr-cta" onClick={() => setRetry((n) => n + 1)}>Kiểm tra lại</button>;
    secondary = <Link to="/vi" className="pr-link">Về ví</Link>;
  }

  return (
    <>
      <SiteBar />
      <main id="main" className="pr">
        <section className={`pr-card pr-card--${copy.tone} keep-motion`} aria-live="polite" aria-busy={copy.tone === 'wait' || undefined}>
          <StatusMark tone={copy.tone} />
          <h1 className="pr-title">{copy.title}</h1>
          {view === 'ok' && <p className="pr-lead">Số dư hiện tại: {balance == null ? '—' : vnd(balance)}</p>}
          {view === 'error' && <p className="pr-lead">{check.message}</p>}
          {copy.lead && <p className="pr-lead">{copy.lead}</p>}
          {(primary || secondary) && (
            <div className="pr-actions">
              {primary}
              {secondary}
            </div>
          )}
        </section>
      </main>
    </>
  );
}

export default function PaymentResultPage() {
  const [params] = useSearchParams();
  const status = params.get('status');
  // Đọc một lần như TopupResult: khoá bị xoá khi rời trang (và ngay sau mount trong StrictMode)
  const [topup] = useState(() => !!sessionStorage.getItem('sd_topup_started'));
  if (topup && status) return <TopupResult status={status} txnRef={params.get('txnRef') ?? ''} />;
  return <DepositOrSessionResult />;
}

function DepositOrSessionResult() {
  const [params] = useSearchParams();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const txnRef = params.get('txnRef') ?? '';
  const status = params.get('status');
  const kind =
    params.get('reason') === 'invalid_signature'
      ? 'invalid'
      : status === 'success'
        ? 'success'
        : status === 'failed'
          ? 'failed'
          : 'none';

  const [check, setCheck] = useState({ phase: 'idle' });
  const [stations, setStations] = useState([]);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!user || !txnRef || kind === 'invalid' || kind === 'none') return undefined;
    let stopped = false;
    let timer = null;
    let attempts = 0;

    async function run() {
      attempts += 1;
      try {
        const found = await findPayment(txnRef);
        if (stopped) return;
        if (!found) {
          setCheck({ phase: 'notfound' });
          return;
        }
        const waiting = found.payment.status === 'pending' && (!found.booking || found.booking.status === 'pending');
        setCheck({ phase: 'found', ...found, gaveUp: waiting && attempts >= POLL_MAX });
        if (waiting && attempts < POLL_MAX) timer = setTimeout(run, POLL_MS);
      } catch (err) {
        if (!stopped) setCheck({ phase: 'error', message: err.message ?? 'Không tải được trạng thái thanh toán.' });
      }
    }

    setCheck({ phase: 'loading' });
    run();
    api.get('/stations').then((s) => !stopped && setStations(s)).catch(() => {});
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [user, txnRef, kind, retry]);

  const view = resolveView({ kind, check, user, authLoading });
  const copy = COPY[view];
  const found = check.phase === 'found' ? check : null;

  // Trạm · cổng của khoản này
  const where = useMemo(() => {
    const portId = found?.booking?.portId ?? found?.session?.portId;
    if (!portId) return null;
    for (const s of stations) {
      const p = s.ports?.find((x) => x.id === portId);
      if (p) return `${s.name} · Cổng ${p.portNumber}`;
    }
    return null;
  }, [found, stations]);

  const b = found?.booking;
  const s = found?.session;
  const code = view === 'depositOk' && b?.checkInCode ? String(b.checkInCode) : '';

  // Nút bước kế: luôn đúng một nút chính
  let primary;
  let secondary = null;
  if (view === 'login') primary = <Link to="/login" state={{ from: location }} className="btn btn--primary pr-cta">Đăng nhập</Link>;
  else if (view === 'depositOk') {
    primary = <Link to="/driver-dashboard" className="btn btn--primary pr-cta">Về trang chủ xem lượt đặt</Link>;
    secondary = <Link to="/bookings" className="pr-link">Xem lịch sử</Link>;
  } else if (view === 'sessionOk') {
    primary = <Link to="/stations" className="btn btn--primary pr-cta">Đặt lượt sạc mới</Link>;
    secondary = <Link to="/driver-dashboard" className="pr-link">Về trang chủ</Link>;
  } else if (view === 'failed' || view === 'timeout') {
    // Cọc còn trong 5 phút giữ chỗ thì trả lại được ở trang chủ; hết hạn thì đặt lại
    const holdLeft = b?.status === 'pending' && b.holdExpiresAt && new Date(b.holdExpiresAt) > new Date();
    primary = holdLeft || s
      ? <Link to="/driver-dashboard" className="btn btn--primary pr-cta">Thử trả lại</Link>
      : <Link to="/stations" className="btn btn--primary pr-cta">Đặt lại chỗ khác</Link>;
    secondary = <Link to="/driver-dashboard" className="pr-link">Về trang chủ</Link>;
  } else if (view === 'slow' || view === 'error') {
    primary = <button type="button" className="btn btn--primary pr-cta" onClick={() => setRetry((n) => n + 1)}>Kiểm tra lại</button>;
    secondary = <Link to="/bookings" className="pr-link">Xem lịch sử</Link>;
  } else if (view === 'checking' || view === 'waiting') {
    primary = null;
    secondary = <Link to="/driver-dashboard" className="pr-link">Về trang chủ, kết quả sẽ cập nhật sau</Link>;
  } else {
    primary = <Link to={user ? '/driver-dashboard' : '/'} className="btn btn--primary pr-cta">Về trang chủ</Link>;
    if (user) secondary = <Link to="/bookings" className="pr-link">Xem lịch sử</Link>;
  }

  return (
    <>
      <SiteBar />
      <main id="main" className="pr">
        <section className={`pr-card pr-card--${copy.tone} keep-motion`} aria-live="polite" aria-busy={copy.tone === 'wait' || undefined}>
          <StatusMark tone={copy.tone} />
          <h1 className="pr-title">{copy.title}</h1>
          <p className="pr-lead">{view === 'error' ? check.message : copy.lead}</p>

          {found && (
            <div className="pr-amount">
              <span>{vnd(found.payment.amount)}</span>
              <small>{b ? 'Tiền cọc' : 'Tiền phiên sạc'}</small>
            </div>
          )}

          {code && (
            <p className="pr-code" aria-label={`Mã check-in ${code.split('').join(' ')}`}>
              {code.split('').map((c, i) => <span key={i} className="keep-motion" style={{ '--i': i }}>{c}</span>)}
            </p>
          )}

          {found && (
            <dl className="pr-rows">
              {where && <div><dt>Trạm</dt><dd>{where}</dd></div>}
              {b && (
                <div>
                  <dt>Khung giờ</dt>
                  <dd>{day(new Date(b.startTime))}, {clock(new Date(b.startTime))}–{clock(new Date(b.endTime))}</dd>
                </div>
              )}
              {s && <div><dt>Điện đã sạc</dt><dd>{Number(s.energyKwh).toLocaleString('vi-VN')} kWh</dd></div>}
              <div><dt>Mã giao dịch</dt><dd className="pr-mono">{txnRef}</dd></div>
            </dl>
          )}

          {(primary || secondary) && (
            <div className="pr-actions">
              {primary}
              {secondary}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
