import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Mascot from '../components/mascot/Mascot';
import Input from '../components/ui/Input';
import { TX_TYPE_LABEL, getCheckoutUrl, getWallet, topupWallet } from '../api/charging';
import { useSocketEvent } from '../api/socket';
import { rememberPayment } from '../utils/lastPayment';
import '../styles/driver.css';
import '../styles/charge.css';

// Ví trả trước: nạp qua VNPay, xem giao dịch. Nạp từ trang sạc thì nhớ đường về (PaymentResultPage đọc lại)

const QUICK_TOPUPS = [50000, 100000, 200000, 500000];

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const money = (n) => (n == null ? '—' : vnd(n));
// Giờ Việt Nam dù máy đặt múi giờ khác
const timeFmt = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (iso) => {
  if (!iso) return '—';
  const p = Object.fromEntries(timeFmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
};
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${vnd(Math.abs(n))}`;

export default function WalletPage() {
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const askedAmount = Number(params.get('amount'));

  const [wallet, setWallet] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingPaymentId, setPendingPaymentId] = useState(null);

  const loadSeq = useRef(0); // lượt tải cũ về sau lượt mới thì bỏ, không để số dư cũ đè số mới
  const amountFilled = useRef(false); // chỉ điền sẵn ở lần tải được đầu tiên

  const load = useCallback(async () => {
    loadSeq.current += 1;
    const seq = loadSeq.current;
    setLoadError('');
    try {
      const w = await getWallet();
      if (seq !== loadSeq.current) return;
      setWallet(w);
      if (!w || amountFilled.current) return;
      amountFilled.current = true;
      const ok = askedAmount >= w.minTopup && askedAmount <= w.maxTopup;
      setAmount(String(ok ? askedAmount : w.minTopup));
    } catch (err) {
      if (seq === loadSeq.current) setLoadError(err.message);
    }
  }, [askedAmount]);

  useEffect(() => {
    load();
  }, [load]);

  useSocketEvent('wallet:update', ({ balance, transaction }) => {
    setWallet((w) => (w ? {
      ...w,
      balance,
      transactions: transaction ? [transaction, ...(w.transactions ?? []).filter((t) => t.id !== transaction.id)] : w.transactions,
    } : w));
    load(); // mức nạp tối thiểu, tối đa đổi theo số dư mà sự kiện không gửi kèm
  });

  async function topup() {
    setError('');
    setPendingPaymentId(null);
    if (!Number.isInteger(Number(amount))) {
      setError('Số tiền phải là số nguyên');
      return;
    }
    setBusy(true);
    try {
      const { paymentId, paymentUrl } = await topupWallet(Number(amount));
      // Trang kết quả hỏi trạng thái thật qua /payments/:id, VNPay chỉ trả về txnRef
      rememberPayment({ paymentId, purpose: 'wallet_topup' });
      sessionStorage.setItem('sd_topup_started', String(Date.now()));
      if (from.startsWith('/sac/')) sessionStorage.setItem('sd_topup_return', from);
      window.location.href = paymentUrl;
    } catch (err) {
      if (err.code === 'PAYMENT_IN_PROGRESS') {
        setError('Bạn có giao dịch nạp chưa xong');
        setPendingPaymentId(err.details?.paymentId ?? null);
      } else {
        setError(err.message);
      }
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    try {
      const { paymentUrl } = await getCheckoutUrl(pendingPaymentId);
      rememberPayment({ paymentId: pendingPaymentId, purpose: 'wallet_topup' });
      sessionStorage.setItem('sd_topup_started', String(Date.now()));
      if (from.startsWith('/sac/')) sessionStorage.setItem('sd_topup_return', from);
      window.location.href = paymentUrl;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (loadError && !wallet) {
    return (
      <div className="dv">
        <section className="dv-hero dv-hero--light" role="alert">
          <Mascot pose="oops" size={128} flush />
          <p className="dv-eyebrow">Không tải được dữ liệu</p>
          <p className="dv-hero__lead">{loadError}</p>
          <button type="button" className="btn btn--primary" onClick={load}>Thử lại</button>
        </section>
      </div>
    );
  }

  if (!wallet) {
    return (
      <div className="dv" aria-busy="true">
        <p className="visually-hidden" role="status">Đang tải ví…</p>
        <div className="dv-skel dv-skel--hero" />
      </div>
    );
  }

  const { balance, minBalance, minTopup, maxTopup } = wallet;
  const transactions = wallet.transactions ?? [];
  const amountNum = Number(amount) || 0;
  const inRange = amountNum >= minTopup && amountNum <= maxTopup;
  const canTopup = maxTopup >= minTopup;

  return (
    <div className="dv">
      <header className="dv-head">
        <h1 className="dv-title">Ví</h1>
      </header>
      <section className="dv-hero dv-hero--light" aria-label="Số dư ví">
        <div className="dv-figure">
          <span className="dv-figure__num">{Math.round(Number(balance) || 0).toLocaleString('vi-VN')}</span>
          <span className="dv-figure__unit">đ</span>
        </div>
        {balance < minBalance && <p className="dv-hero__heads-up">Cần tối thiểu {vnd(minBalance)} để bắt đầu sạc</p>}

        {!canTopup ? (
          // Trần 10.000.000đ là WALLET_MAX_BALANCE_VND của backend; /wallet chưa trả số này
          <p className="dv-hero__note">Số dư đã gần mức tối đa 10.000.000đ, chưa nạp thêm được</p>
        ) : (
          <>
            <div className="ch-quick">
              {QUICK_TOPUPS.filter((v) => v >= minTopup && v <= maxTopup).map((v) => (
                <button key={v} type="button" className={`btn btn--sm${amountNum === v ? ' btn--primary' : ''}`} aria-pressed={amountNum === v} onClick={() => setAmount(String(v))}>
                  {vnd(v)}
                </button>
              ))}
            </div>
            <Input
              id="topup-amount"
              label="Số tiền nạp (đ)"
              type="number"
              inputMode="numeric"
              min={minTopup}
              max={maxTopup}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              hint={amountNum > 0 && Number.isInteger(amountNum) ? vnd(amountNum) : ''}
            />
            <p className="dv-hero__note">Từ {money(minTopup)} đến {money(maxTopup)}</p>
            {error && <p className="form-error dv-error" role="alert">{error}</p>}
            <div className="dv-hero__actions">
              <button type="button" className="btn btn--primary dv-cta" disabled={!inRange || busy} aria-busy={busy || undefined} onClick={topup}>Nạp</button>
              {pendingPaymentId && (
                <button type="button" className="dv-textbtn" disabled={busy} onClick={resume}>Tiếp tục thanh toán</button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="dv-history" aria-labelledby="wallet-tx-h">
        <div className="dv-history__head">
          <h2 id="wallet-tx-h" className="dv-h2">Giao dịch</h2>
        </div>
        {transactions.length === 0 ? (
          <p className="dv-empty">Chưa có giao dịch</p>
        ) : (
          <table className="dv-tbl">
            <thead>
              <tr>
                <th scope="col" className="dv-tbl__opt">Thời gian</th>
                <th scope="col">Loại</th>
                <th scope="col" className="dv-tbl__num">Số tiền</th>
                <th scope="col" className="dv-tbl__num">Số dư sau</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id}>
                  <td className="dv-tbl__opt">{when(t.createdAt)}</td>
                  <td>
                    {TX_TYPE_LABEL[t.type] ?? '—'}
                    <span className="dv-tbl__sub dv-tbl__sub--time">{when(t.createdAt)}</span>
                  </td>
                  <td className="dv-tbl__num">
                    <span className={`dv-tag ${t.amount >= 0 ? 'dv-tag--paid' : 'dv-tag--debt'}`}>{signed(t.amount)}</span>
                  </td>
                  <td className="dv-tbl__num">{money(t.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
