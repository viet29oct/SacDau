import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSocketEvent } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';

const ALERTS_SHOWN = 3;

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
const formatTime = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const formatKwh = (n) => `${Number(n).toLocaleString('vi-VN')} kWh`;

export default function DriverDashboardPage() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState(null);
  const [ports, setPorts] = useState({});
  const [alerts, setAlerts] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [paying, setPaying] = useState(null);
  const [payError, setPayError] = useState('');

  const load = useCallback(async () => {
    const [mine, stations] = await Promise.all([api.get('/sessions/me'), api.get('/stations')]);
    setSessions(mine);
    // Phiên chỉ có portId; tra tên trạm và số cổng từ danh sách trạm công khai
    const map = {};
    for (const s of stations) for (const p of s.ports) map[p.id] = `${s.name}, cổng ${p.portNumber}`;
    setPorts(map);
  }, []);

  useEffect(() => {
    load().catch((err) => setLoadError(err.message));
  }, [load]);

  useSocketEvent('session:update', (session) => {
    if (session.userId !== user?.id) return;
    setSessions((list) => [session, ...(list ?? []).filter((s) => s.id !== session.id)]);
  });

  useSocketEvent('alert', (a) => {
    setAlerts((list) => [{ ...a, at: new Date().toISOString() }, ...list].slice(0, ALERTS_SHOWN));
  });

  async function pay(session) {
    setPayError('');
    setPaying(session.id);
    try {
      const { paymentUrl } = await api.post('/payments', { chargingSessionId: session.id });
      window.location.assign(paymentUrl);
    } catch (err) {
      setPayError(err.message ?? 'Không tạo được giao dịch thanh toán');
      setPaying(null);
    }
  }

  const portName = (portId) => ports[portId] ?? `Cổng #${portId}`;
  const active = sessions?.find((s) => !s.endedAt) ?? null;
  const unpaid = (sessions ?? []).filter((s) => s.endedAt && s.paymentStatus === 'unpaid' && s.amountDue > 0);
  const recent = (sessions ?? []).filter((s) => s.endedAt).slice(0, 5);

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Xin chào, {user?.name}</h1>
        <p className="app-lead">Phiên sạc của bạn cập nhật trực tiếp từ cổng sạc. Trả phần còn lại qua VNPay khi rút súng.</p>
      </Card>

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {sessions === null && !loadError && (
        <p className="loading" role="status">
          Đang tải…
        </p>
      )}

      {alerts.length > 0 && (
        <section className="board" aria-label="Thông báo" aria-live="polite">
          <div className="board__head">
            <h2 className="board__title">Thông báo</h2>
          </div>
          <ul className="app-list">
            {alerts.map((a) => (
              <li key={`${a.at}-${a.type}`}>
                <span className="app-list__time">{formatTime(a.at)}</span> {a.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {sessions !== null && (
        <section className="board" aria-label="Phiên đang sạc" aria-live="polite">
          <div className="board__head">
            <h2 className="board__title">Phiên đang sạc</h2>
            <span className="board__live">Cập nhật trực tiếp</span>
          </div>
          {active ? (
            <>
              <div className="plate board__plate">
                <span className="plate__label">Đã sạc</span>
                <span className="plate__figure">{formatKwh(active.energyKwh)}</span>
              </div>
              <dl className="rules app-rules">
                <div>
                  <dt>Cổng</dt>
                  <dd>{portName(active.portId)}</dd>
                </div>
                <div>
                  <dt>Bắt đầu</dt>
                  <dd>{formatTime(active.startedAt)}</dd>
                </div>
                {active.idleFee > 0 && (
                  <div>
                    <dt>Phí chiếm chỗ</dt>
                    <dd>{formatVnd(active.idleFee)}</dd>
                  </div>
                )}
              </dl>
            </>
          ) : (
            <p className="board__note">
              Chưa có phiên nào đang sạc. Đặt chỗ ở{' '}
              <Link to="/stations" className="link">
                bản đồ trạm
              </Link>
              , check-in với quản lý trạm rồi cắm súng sạc.
            </p>
          )}
        </section>
      )}

      {unpaid.length > 0 && (
        <section className="board" aria-label="Cần thanh toán">
          <div className="board__head">
            <h2 className="board__title">Cần thanh toán</h2>
          </div>
          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Phiên</th>
                <th scope="col">Cổng</th>
                <th scope="col" className="num">
                  Còn phải trả
                </th>
                <th scope="col">
                  <span className="visually-hidden">Thanh toán</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {unpaid.map((s) => (
                <tr key={s.id}>
                  <td className="board__port">#{s.id}</td>
                  <td>{portName(s.portId)}</td>
                  <td className="num">{formatVnd(s.amountDue)}</td>
                  <td>
                    <Button
                      className="btn--sm"
                      disabled={paying !== null}
                      aria-busy={paying === s.id || undefined}
                      onClick={() => pay(s)}
                    >
                      {paying === s.id ? 'Đang chuyển…' : 'Trả qua VNPay'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {payError && (
            <p className="board__note form-error" role="alert">
              {payError}
            </p>
          )}
        </section>
      )}

      {recent.length > 0 && (
        <section className="board" aria-label="Phiên gần đây">
          <div className="board__head">
            <h2 className="board__title">Phiên gần đây</h2>
          </div>
          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Phiên</th>
                <th scope="col">Cổng</th>
                <th scope="col" className="num">
                  Điện năng
                </th>
                <th scope="col" className="num">
                  Tổng tiền
                </th>
              </tr>
            </thead>
            <tbody>
              {recent.map((s) => (
                <tr key={s.id}>
                  <td className="board__port">#{s.id}</td>
                  <td>{portName(s.portId)}</td>
                  <td className="num">{formatKwh(s.energyKwh)}</td>
                  <td className="num">{formatVnd(s.cost ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
