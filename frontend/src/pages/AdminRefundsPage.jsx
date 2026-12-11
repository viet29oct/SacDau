import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import '../styles/ops.css';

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
    <div className="ops-page">
      <header className="ops-head">
        <h1 className="ops-title">Hoàn cọc</h1>
        <p className="ops-lead">
          Khoản cần hoàn: cọc của lượt bị huỷ sớm hoặc do trạm huỷ, giao dịch trả trùng. Hoàn tiền cho khách ngoài hệ
          thống rồi bấm xác nhận.
        </p>
      </header>

      {payments && view === 'due' && (
        <section className="ops-kpis ops-kpis--2" aria-label="Tổng cần hoàn">
          <div className="ops-kpi ops-kpi--warn">
            <span className="ops-kpi__label">Khoản cần hoàn</span>
            <span className="ops-kpi__value">{payments.length}</span>
            <span className="ops-kpi__sub">Chờ hoàn tiền và xác nhận</span>
          </div>
          <div className="ops-kpi ops-kpi--forest">
            <span className="ops-kpi__label">Tổng tiền cần hoàn</span>
            <span className="ops-kpi__value">{formatVnd(total)}</span>
            <span className="ops-kpi__sub">Hoàn ngoài hệ thống rồi xác nhận</span>
          </div>
        </section>
      )}

      {error && (
        <p className="ops-banner ops-banner--err" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="ops-banner ops-banner--ok" role="status">
          {done}
        </p>
      )}

      <section className="ops-card" aria-label="Danh sách hoàn tiền">
        <div className="ops-card__head">
          <h2 className="ops-card__title">{view === 'due' ? 'Cần hoàn' : 'Đã hoàn'}</h2>
          <div className="ops-tabs" role="group" aria-label="Trạng thái hoàn cọc">
            <button
              type="button"
              className="ops-tab"
              aria-pressed={view === 'due'}
              onClick={() => setView('due')}
            >
              Cần hoàn
            </button>
            <button
              type="button"
              className="ops-tab"
              aria-pressed={view === 'refunded'}
              onClick={() => setView('refunded')}
            >
              Đã hoàn
            </button>
          </div>
        </div>
        {payments === null ? (
          <p className="ops-loading" role="status">
            Đang tải…
          </p>
        ) : payments.length === 0 ? (
          <p className="ops-empty">{view === 'due' ? 'Không có khoản nào cần hoàn.' : 'Chưa hoàn khoản nào.'}</p>
        ) : (
          <div className="ops-table-wrap">
            <table className="ops-table">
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
                {payments.map((p) => {
                  const txnRef = p.vnpayTransactionNo ?? p.vnpayTxnRef;
                  return (
                    <tr key={p.id}>
                      <td>
                        <strong>#{p.id}</strong>
                        <p className="form-note">{txnRef ? `VNPay ${txnRef}` : 'Mã giao dịch đang cập nhật'}</p>
                      </td>
                      <td>
                        {p.payerName ?? '—'}
                        {p.payerEmail && <p className="form-note">{p.payerEmail}</p>}
                      </td>
                      <td>
                        <div className="ops-actions ops-actions--start">
                          <span className="ops-chip ops-chip--neutral">{PURPOSE_LABEL[p.purpose] ?? p.purpose}</span>
                          <span className={`ops-chip ${view === 'due' ? 'ops-chip--warn' : 'ops-chip--free'}`}>
                            {view === 'due' ? 'Cần hoàn' : 'Đã hoàn'}
                          </span>
                        </div>
                        {p.bookingId && <p className="form-note">Lượt đặt #{p.bookingId}</p>}
                      </td>
                      <td>{p.paidAt ? fmt(p.paidAt) : '—'}</td>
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
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {confirming && (
          <form onSubmit={submit} className="ops-inline-form">
            <h3 className="ops-card__title">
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
            <div className="ops-actions ops-actions--start">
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
