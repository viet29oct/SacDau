import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—');

const PURPOSE_LABEL = { booking_deposit: 'Cọc đặt chỗ', session: 'Tiền phiên sạc' };

// Hệ thống không hoàn qua API VNPay: admin hoàn tay (chuyển khoản/VNPay merchant) rồi xác nhận ở đây
export default function AdminRefundsPage() {
  const [view, setView] = useState('due');
  const [payments, setPayments] = useState(null);
  const [confirming, setConfirming] = useState(null); // { payment, note }
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async (status) => {
    setPayments(await api.get(`/payments/refunds?status=${status}`));
  }, []);

  useEffect(() => {
    setError('');
    load(view).catch((err) => {
      setPayments([]);
      setError(err.message);
    });
  }, [view, load]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setDone('');
    setSubmitting(true);
    try {
      const note = confirming.note.trim();
      await api.post(`/payments/${confirming.payment.id}/mark-refunded`, note ? { note } : {});
      setDone(`Đã xác nhận hoàn ${formatVnd(confirming.payment.amount)} cho ${confirming.payment.payerName ?? 'người trả'}.`);
      setConfirming(null);
      await load(view);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const total = payments?.reduce((sum, p) => sum + p.amount, 0) ?? 0;

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Hoàn cọc</h1>
        <p className="app-lead">
          Khoản cần hoàn: cọc của lượt bị huỷ sớm hoặc do trạm huỷ, giao dịch trả trùng. Hoàn tiền cho khách ngoài hệ
          thống rồi bấm xác nhận.
        </p>
      </Card>

      {payments && view === 'due' && (
        <section className="app-stats" aria-label="Tổng cần hoàn">
          <div className="plate">
            <span className="plate__label">Khoản cần hoàn</span>
            <span className="plate__figure">{payments.length}</span>
          </div>
          <div className="plate">
            <span className="plate__label">Tổng tiền cần hoàn</span>
            <span className="plate__figure">{formatVnd(total)}</span>
          </div>
        </section>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="form-note" role="status">
          {done}
        </p>
      )}

      <section className="board" aria-label="Danh sách hoàn tiền">
        <div className="board__head on-ink">
          <h2 className="board__title">{view === 'due' ? 'Cần hoàn' : 'Đã hoàn'}</h2>
          <div className="board__actions">
            <Button
              variant={view === 'due' ? 'primary' : 'secondary'}
              className="btn--sm"
              aria-pressed={view === 'due'}
              onClick={() => setView('due')}
            >
              Cần hoàn
            </Button>
            <Button
              variant={view === 'refunded' ? 'primary' : 'secondary'}
              className="btn--sm"
              aria-pressed={view === 'refunded'}
              onClick={() => setView('refunded')}
            >
              Đã hoàn
            </Button>
          </div>
        </div>
        {payments === null ? (
          <p className="board__note" role="status">
            Đang tải…
          </p>
        ) : payments.length === 0 ? (
          <p className="board__note">{view === 'due' ? 'Không có khoản nào cần hoàn.' : 'Chưa hoàn khoản nào.'}</p>
        ) : (
          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Giao dịch</th>
                <th scope="col">Khách</th>
                <th scope="col">Loại</th>
                <th scope="col">Đã trả lúc</th>
                <th scope="col" className="num">
                  Số tiền
                </th>
                <th scope="col" className="num">
                  <span className="visually-hidden">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="board__port">#{p.id}</span>
                    <p className="form-note">VNPay {p.vnpayTransactionNo ?? p.vnpayTxnRef}</p>
                  </td>
                  <td>
                    {p.payerName ?? '—'}
                    {p.payerEmail && <p className="form-note">{p.payerEmail}</p>}
                  </td>
                  <td>
                    {PURPOSE_LABEL[p.purpose] ?? p.purpose}
                    {p.bookingId && <p className="form-note">Lượt đặt #{p.bookingId}</p>}
                  </td>
                  <td>{fmt(p.paidAt)}</td>
                  <td className="num">{formatVnd(p.amount)}</td>
                  <td className="num">
                    {view === 'due' && (
                      <Button
                        variant="secondary"
                        className="btn--sm"
                        onClick={() => {
                          setDone('');
                          setConfirming({ payment: p, note: '' });
                        }}
                      >
                        Đã hoàn
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {confirming && (
          <form onSubmit={submit} className="form-panel app-inline-form">
            <h3 className="app-subtitle">
              Xác nhận đã hoàn {formatVnd(confirming.payment.amount)} cho {confirming.payment.payerName ?? 'khách'}
            </h3>
            <Input
              id="refund-note"
              label="Ghi chú (mã giao dịch hoàn, kênh hoàn)"
              maxLength={500}
              placeholder="Vd: hoàn qua VNPay merchant, mã 14231999"
              value={confirming.note}
              onChange={(e) => setConfirming({ ...confirming, note: e.target.value })}
            />
            <div className="board__actions app-inline-form__actions">
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                Thôi
              </Button>
              <Button type="submit" disabled={submitting} aria-busy={submitting || undefined}>
                {submitting ? 'Đang xác nhận…' : 'Xác nhận đã hoàn'}
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
