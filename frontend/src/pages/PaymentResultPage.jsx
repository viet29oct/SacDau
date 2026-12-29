import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { getWallet } from '../api/charging';
import { useSocketEvent } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import SiteBar from '../components/SiteBar';
import Mascot from '../components/mascot/Mascot';
import { recallPayment } from '../utils/lastPayment';
import '../styles/payment.css';

// Backend chuyển về đây sau /payments/vnpay-return (docs/contracts.md mục 4).
// Query string do người dùng sửa được, nên trạng thái thật luôn hỏi lại backend.
// Tiền được xác nhận khi VNPay gọi IPN; IPN có thể tới sau vài giây nên trang hỏi lại vài lần.

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

// tone: ok | wait | bad | info
const COPY = {
  checking: { tone: 'wait', title: 'Đang kiểm tra với VNPay…', lead: 'Thường chỉ mất vài giây.' },
  login: { tone: 'info', title: 'Đăng nhập để xem kết quả.', lead: 'Kết quả thanh toán chỉ hiện cho chủ tài khoản đã trả.' },
  invalid: { tone: 'bad', title: 'Không xác minh được kết quả.', lead: 'Dữ liệu VNPay gửi về không khớp chữ ký nên hệ thống không ghi nhận giao dịch này.' },
  notfound: { tone: 'info', title: 'Đã nhận kết quả từ VNPay.', lead: 'Trang này không tra được giao dịch tương ứng. Số dư và giao dịch mới nhất luôn có ở trang Ví.' },
  none: { tone: 'info', title: 'Chưa có kết quả thanh toán.', lead: 'Trang này hiện kết quả sau khi bạn nạp ví qua VNPay.' },
};

const FIGURE = {
  wait: { pose: 'thinking', busy: true },
  ok: { pose: 'found' },
  info: { pose: 'hello' },
  bad: { pose: 'oops', still: true },
};

function StatusFigure({ tone }) {
  return (
    <div className="pr-figure">
      <Mascot size={128} {...FIGURE[tone]} />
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
    </div>
  );
}

const TOPUP_POLL_MS = 2000;
const TOPUP_POLL_FOR = 30000;

const TOPUP_COPY = {
  checking: COPY.checking,
  waiting: { tone: 'wait', title: 'Đang chờ VNPay xác nhận…', lead: 'Ví sẽ được cộng ngay khi VNPay báo về. Bạn không cần làm gì thêm.' },
  slow: { tone: 'info', title: 'Chưa nhận được xác nhận từ VNPay.', lead: 'Ví chưa thay đổi. Nếu tiền đã bị trừ, ví vẫn được cộng khi VNPay báo về, bạn có thể xem lại ở trang Ví.' },
  ok: { tone: 'ok', title: 'Nạp tiền thành công', lead: '' },
  failed: { tone: 'bad', title: 'Nạp tiền không thành công, ví chưa được cộng tiền', lead: '' },
  notfound: { tone: 'info', title: 'Không tra được giao dịch nạp này.', lead: 'Số dư mới nhất luôn có ở trang Ví.' },
  error: { tone: 'bad', title: 'Chưa tải được trạng thái giao dịch.', lead: '' },
  login: COPY.login,
};

// Kết quả nạp ví. status trên URL sửa được nên trạng thái lấy từ /payments/:id (paymentId WalletPage nhớ lúc đi);
// IPN có thể tới sau khi VNPay chuyển về, nên còn pending thì hỏi lại trong 30 giây và nghe wallet:update
function TopupResult({ status, txnRef }) {
  const { user, loading: authLoading, authError, checkSession } = useAuth();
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
  const [rechecking, setRechecking] = useState(false);
  const sessionError = user ? null : authError;

  async function recheckSession() {
    setRechecking(true);
    await checkSession();
    setRechecking(false);
  }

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
  if (authLoading || rechecking) view = 'checking';
  else if (sessionError) view = 'error';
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
    secondary = back ? <Link to={back} className="btn pr-cta">Quay lại trang sạc</Link> : <Link to="/vi" className="btn pr-cta">Về ví</Link>;
  } else if (view === 'slow' || view === 'error') {
    primary = <button type="button" className="btn btn--primary pr-cta" onClick={sessionError ? recheckSession : () => setRetry((n) => n + 1)}>Kiểm tra lại</button>;
    secondary = <Link to="/vi" className="btn pr-cta">Về ví</Link>;
  }

  return (
    <>
      <SiteBar />
      <main id="main" className="pr">
        <section className={`pr-card pr-card--${copy.tone} keep-motion`} aria-live="polite" aria-busy={copy.tone === 'wait' || undefined}>
          <StatusFigure tone={copy.tone} />
          <h1 className="pr-title">{copy.title}</h1>
          {view === 'ok' && <p className="pr-lead">Số dư hiện tại: {balance == null ? '—' : vnd(balance)}</p>}
          {view === 'error' && <p className="pr-lead">{sessionError ? sessionError.message : check.message}</p>}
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

// Mở lại link kết quả cũ, hoặc mở ở trình duyệt khác nơi bấm nạp: không có giao dịch nào để đối chiếu,
// và status trên URL sửa được nên không dùng nó để báo thành công
function PlainResult({ status, reason }) {
  const { user, loading: authLoading } = useAuth();
  const copy = reason === 'invalid_signature' ? COPY.invalid : status ? COPY.notfound : COPY.none;
  const isDriver = user?.role === 'driver';
  return (
    <>
      <SiteBar />
      <main id="main" className="pr">
        <section className={`pr-card pr-card--${copy.tone} keep-motion`} aria-live="polite">
          <StatusFigure tone={copy.tone} />
          <h1 className="pr-title">{copy.title}</h1>
          <p className="pr-lead">{copy.lead}</p>
          {!authLoading && (
            <div className="pr-actions">
              <Link to={isDriver ? '/vi' : '/'} className="btn btn--primary pr-cta">{isDriver ? 'Về ví' : 'Về trang chủ'}</Link>
              {isDriver && <Link to="/lich-su" className="btn pr-cta">Xem lịch sử</Link>}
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
  return <PlainResult status={status} reason={params.get('reason')} />;
}
