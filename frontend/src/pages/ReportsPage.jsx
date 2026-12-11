import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import PageErrorBoundary from '../components/PageErrorBoundary';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import '../styles/ops.css';

const DEFAULT_DAYS = 30;

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
// YYYY-MM-DD theo giờ máy; backend hiểu dạng này là trọn ngày giờ Việt Nam (contracts.md mục 4)
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// Một thanh ngang: chiều dài theo giá trị lớn nhất của cùng bảng, số in ở đầu thanh
function BarCell({ value, max, label }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="bar-cell" title={label}>
      <span className="bar-cell__bar" style={{ width: `${pct}%` }} aria-hidden="true" />
      <span className="bar-cell__value">{label}</span>
    </div>
  );
}

function ReportsPageContent() {
  const { user } = useAuth();
  const [range, setRange] = useState({ from: isoDay(daysAgo(DEFAULT_DAYS - 1)), to: isoDay(new Date()) });
  const [applied, setApplied] = useState(range);
  const [revenue, setRevenue] = useState(null);
  const [usage, setUsage] = useState(null);
  const [stationNames, setStationNames] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async ({ from, to }) => {
    const qs = `from=${from}&to=${to}`;
    const [r, u, stations] = await Promise.all([
      api.get(`/reports/revenue?${qs}`),
      api.get(`/reports/usage?${qs}`),
      api.get('/stations/managed'),
    ]);
    setRevenue(r);
    setUsage(u);
    setStationNames(Object.fromEntries(stations.map((s) => [s.id, s.name])));
  }, []);

  useEffect(() => {
    setLoading(true);
    setError('');
    load(applied)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [applied, load]);

  function submit(e) {
    e.preventDefault();
    if (range.from > range.to) {
      setError('Ngày bắt đầu phải trước ngày kết thúc.');
      return;
    }
    setApplied(range);
  }

  const nameOf = (id) => stationNames[id] ?? `Trạm #${id}`;
  const stationRevenue = [...(revenue?.byStation ?? [])].sort((a, b) => b.revenue - a.revenue);
  const stationUsage = [...(usage?.byStation ?? [])].sort((a, b) => b.count - a.count);
  const totalUsage = stationUsage.reduce((sum, s) => sum + s.count, 0);
  // API chỉ trả giờ có phiên; bù đủ 24 cột để trục giờ liền mạch
  const counted = Object.fromEntries((usage?.byHour ?? []).map((h) => [h.hour, h.count]));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: counted[hour] ?? 0 }));
  const maxHour = Math.max(0, ...hours.map((h) => h.count));
  const peak = hours.find((h) => h.count === maxHour && maxHour > 0);
  const isAdmin = user?.role === 'admin';

  return (
    <div className="ops-page">
      <header className="ops-head ops-head__row">
        <div>
          <h1 className="ops-title">Báo cáo</h1>
          <p className="ops-lead">
            {isAdmin
              ? 'Doanh thu, tiền đã thu, còn nợ, cọc bị mất, thất thoát do phiên trái phép và giờ cao điểm của toàn hệ thống.'
              : 'Doanh thu và tình hình sử dụng các trạm bạn quản lý.'}
          </p>
        </div>
        <form onSubmit={submit} className="ops-date-bar">
          <Input
            id="from"
            label="Từ ngày"
            type="date"
            required
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
          <Input
            id="to"
            label="Đến ngày"
            type="date"
            required
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
          <Button type="submit" disabled={loading} aria-busy={loading || undefined}>
            {loading ? 'Đang tải…' : 'Xem báo cáo'}
          </Button>
        </form>
      </header>

      {error && (
        <p className="ops-banner ops-banner--err" role="alert">
          {error}
        </p>
      )}

      {loading && !revenue && (
        <p className="ops-loading" role="status">
          Đang tải báo cáo…
        </p>
      )}

      {revenue && (
        <>
          <section className="ops-kpis ops-kpis--4" aria-label="Tổng quan doanh thu">
            <div className="ops-kpi ops-kpi--forest">
              <span className="ops-kpi__label">Doanh thu</span>
              <span className="ops-kpi__value">{formatVnd(revenue.totalRevenue)}</span>
            </div>
            <div className="ops-kpi">
              <span className="ops-kpi__label">Đã thu qua VNPay</span>
              <span className="ops-kpi__value">{formatVnd(revenue.collectedRevenue)}</span>
            </div>
            <div className={`ops-kpi${revenue.refundsDue > 0 ? ' ops-kpi--warn' : ''}`}>
              <span className="ops-kpi__label">Cần hoàn</span>
              <span className="ops-kpi__value">{formatVnd(revenue.refundsDue)}</span>
            </div>
            <div className={`ops-kpi${revenue.unauthorized.amount > 0 ? ' ops-kpi--danger' : ''}`}>
              <span className="ops-kpi__label">Thất thoát</span>
              <span className="ops-kpi__value">{formatVnd(revenue.unauthorized.amount)}</span>
              <span className="ops-kpi__sub">
                {revenue.unauthorized.sessions} phiên ·{' '}
                {Number(revenue.unauthorized.energyKwh).toLocaleString('vi-VN')} kWh
              </span>
            </div>
          </section>

          <div className="ops-summary-strip" aria-label="Thông số bổ sung">
            <span className="ops-chip ops-chip--neutral">Phiên sạc: {revenue.totalSessions}</span>
            <span className={`ops-chip ${revenue.outstandingRevenue > 0 ? 'ops-chip--warn' : 'ops-chip--neutral'}`}>
              Còn nợ: {formatVnd(revenue.outstandingRevenue)}
            </span>
            <span className="ops-chip ops-chip--neutral">
              {viDate(applied.from)} → {viDate(applied.to)}
            </span>
          </div>
        </>
      )}

      {usage && (
        <section className="ops-card" aria-label="Lượt sạc theo giờ">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Lượt sạc theo giờ trong ngày</h2>
            <span className={`ops-chip ${peak ? 'ops-chip--free' : 'ops-chip--neutral'}`}>
              {peak ? `Cao điểm: ${peak.hour}h (${peak.count} lượt)` : 'Chưa có lượt sạc'}
            </span>
          </div>
          {maxHour === 0 ? (
            <p className="ops-empty">Chưa có phiên sạc nào trong khoảng này.</p>
          ) : (
            <>
              <div className="ops-hour-wrap">
                <ol className="hour-chart ops-hour-chart" aria-label="Số phiên sạc bắt đầu theo từng giờ">
                  {hours.map((h) => (
                    <li
                      key={h.hour}
                      className="hour-chart__col"
                      title={`${h.hour}h: ${h.count} lượt`}
                      aria-label={`${h.hour} giờ: ${h.count} lượt`}
                    >
                      <span className="hour-chart__value">{h.count > 0 && h.count === maxHour ? h.count : ''}</span>
                      <span
                        className="hour-chart__bar"
                        style={{ height: `${(h.count / maxHour) * 100}%` }}
                        aria-hidden="true"
                      />
                      <span className="hour-chart__hour">{h.hour % 3 === 0 ? `${h.hour}h` : ''}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="ops-card__foot form-note">
                Tính theo giờ bắt đầu phiên (giờ Việt Nam). Rê chuột lên cột để xem số lượt.
              </p>
            </>
          )}
        </section>
      )}

      {revenue && (
        <section className="ops-card" aria-label="Chi tiết tiền">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Chi tiết tiền</h2>
            <span className="ops-chip ops-chip--neutral">
              {viDate(applied.from)} → {viDate(applied.to)}
            </span>
          </div>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <tbody>
                <tr>
                  <td>Phí chiếm chỗ (đã gồm trong doanh thu)</td>
                  <td className="num">{formatVnd(revenue.idleFees)}</td>
                </tr>
                <tr>
                  <td>Cọc bị mất (không đến, huỷ sát giờ)</td>
                  <td className="num">{formatVnd(revenue.forfeitedDeposits)}</td>
                </tr>
                <tr>
                  <td>Đang cần hoàn cho khách</td>
                  <td className="num">{formatVnd(revenue.refundsDue)}</td>
                </tr>
                <tr className={revenue.unauthorized.sessions > 0 ? 'ops-row--down' : undefined}>
                  <td>
                    Thất thoát do phiên trái phép
                    <p className="form-note">
                      {revenue.unauthorized.sessions} phiên ·{' '}
                      {Number(revenue.unauthorized.energyKwh).toLocaleString('vi-VN')} kWh
                    </p>
                  </td>
                  <td className="num">{formatVnd(revenue.unauthorized.amount)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {revenue && usage && (
        <div className="ops-split-even">
          <section className="ops-card" aria-label="Doanh thu theo trạm">
            <div className="ops-card__head">
              <h2 className="ops-card__title">Doanh thu theo trạm</h2>
            </div>
            {stationRevenue.length === 0 ? (
              <p className="ops-empty">Chưa có doanh thu.</p>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      <th scope="col">Doanh thu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stationRevenue.map((s) => (
                      <tr key={s.stationId}>
                        <td>{nameOf(s.stationId)}</td>
                        <td className="bar-td">
                          <BarCell value={s.revenue} max={stationRevenue[0].revenue} label={formatVnd(s.revenue)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="ops-card" aria-label="Tỷ lệ sử dụng theo trạm">
            <div className="ops-card__head">
              <h2 className="ops-card__title">Tỷ lệ sử dụng theo trạm</h2>
            </div>
            {stationUsage.length === 0 ? (
              <p className="ops-empty">Chưa có lượt sạc.</p>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      <th scope="col">Lượt sạc (tỷ lệ)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stationUsage.map((s) => (
                      <tr key={s.stationId}>
                        <td>{nameOf(s.stationId)}</td>
                        <td className="bar-td">
                          <BarCell
                            value={s.count}
                            max={stationUsage[0].count}
                            label={`${s.count} (${Math.round((s.count / totalUsage) * 100)}%)`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

// "2026-11-12" → "12/11/2026"
const viDate = (d) => d.split('-').reverse().join('/');

export default function ReportsPage() {
  return (
    <PageErrorBoundary title="Báo cáo">
      <ReportsPageContent />
    </PageErrorBoundary>
  );
}
