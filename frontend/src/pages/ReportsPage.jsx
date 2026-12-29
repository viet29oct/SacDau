import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { getRevenueReport, getUsageReport } from '../api/charging';
import { useAuth } from '../context/AuthContext';
import PageErrorBoundary from '../components/PageErrorBoundary';
import Button from '../components/ui/Button';
import DateInput from '../components/ui/DateInput';
import { downloadReport } from '../utils/reportFile';
import '../styles/ops.css';

const DEFAULT_DAYS = 30;
const TOP_STATIONS = 10;

const formatVnd = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
// YYYY-MM-DD theo giờ Việt Nam dù máy đặt múi giờ khác, vì backend hiểu là trọn ngày Việt Nam (contracts.md mục 4)
const vnDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
const isoDay = (d) => vnDay.format(d);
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

// Mỗi bảng chỉ hiện các trạm đứng đầu, bấm mới hiện đủ. Thu gọn thì đầu bảng đã trôi lên trên nên cuộn về lại
function ShowAllStations({ total, open, onToggle }) {
  if (total <= TOP_STATIONS) return null;
  return (
    <div className="ops-card__foot">
      <Button
        variant="secondary"
        className="btn--sm"
        aria-expanded={open}
        onClick={(e) => {
          const card = e.currentTarget.closest('section');
          if (open && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' });
          onToggle();
        }}
      >
        {open ? 'Thu gọn' : `Xem tất cả ${total} trạm`}
      </Button>
    </div>
  );
}

function ReportsPageContent() {
  const { user } = useAuth();
  const [range, setRange] = useState({ from: isoDay(daysAgo(DEFAULT_DAYS - 1)), to: isoDay(new Date()) });
  const [applied, setApplied] = useState(range);
  const [revenue, setRevenue] = useState(null);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [allRevenue, setAllRevenue] = useState(false);
  const [allUsage, setAllUsage] = useState(false);
  const [shares, setShares] = useState({}); // id trạm -> % chia hiện tại, chỉ tải cho đối tác
  const isAdmin = user?.role === 'admin';

  const load = useCallback(async ({ from, to }) => {
    const qs = `from=${from}&to=${to}`;
    const [r, u] = await Promise.all([getRevenueReport(qs), getUsageReport(qs)]);
    setRevenue(r);
    setUsage(u);
  }, []);

  useEffect(() => {
    setLoading(true);
    setError('');
    load(applied)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [applied, load]);

  // Không tải được thì cột mức chia ghi "—", báo cáo vẫn xem được
  useEffect(() => {
    if (isAdmin) return;
    api
      .get('/stations/managed')
      .then((list) => setShares(Object.fromEntries(list.map((s) => [s.id, s.partnerSharePercent]))))
      .catch(() => {});
  }, [isAdmin]);

  function submit(e) {
    e.preventDefault();
    if (range.from > range.to) {
      setError('Ngày bắt đầu phải trước ngày kết thúc.');
      return;
    }
    // Số của khoảng cũ mà để lại thì bị đọc nhầm thành của khoảng mới, nhất là khi tải lỗi
    if (range.from !== applied.from || range.to !== applied.to) {
      setRevenue(null);
      setUsage(null);
    }
    // Object mới để bấm lại cùng khoảng ngày vẫn tải lại
    setApplied({ ...range });
  }

  // Đối tác quan tâm phần mình nhận nên bảng của họ xếp và vẽ thanh theo số đó
  const barKey = isAdmin ? 'revenue' : 'partnerShare';
  const stationRevenue = [...(revenue?.byStation ?? [])].sort((a, b) => b[barKey] - a[barKey] || b.revenue - a.revenue);
  const energyRevenue = revenue ? revenue.totalRevenue - revenue.idleFees : 0;
  const soldKwh = stationRevenue.reduce((sum, s) => sum + Number(s.energyKwh ?? 0), 0);
  const shareText = (id) => (shares[id] == null ? '—' : `${shares[id]}%`);
  const stationUsage = [...(usage?.byStation ?? [])].sort((a, b) => b.count - a.count);
  const totalUsage = stationUsage.reduce((sum, s) => sum + s.count, 0);
  // API chỉ trả giờ có phiên; bù đủ 24 cột để trục giờ liền mạch
  const counted = Object.fromEntries((usage?.byHour ?? []).map((h) => [h.hour, h.count]));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: counted[hour] ?? 0 }));
  const maxHour = Math.max(0, ...hours.map((h) => h.count));
  const peak = hours.find((h) => h.count === maxHour && maxHour > 0);

  return (
    <div className="ops-page">
      <header className="ops-head ops-head__row">
        <div>
          <h1 className="ops-title">Báo cáo</h1>
          <p className="ops-lead">
            {isAdmin
              ? 'Doanh thu, phí chiếm chỗ, tiền nạp ví và giờ đông khách của toàn hệ thống.'
              : 'Phần tiền bạn được nhận, doanh thu và tình hình sử dụng các trạm bạn quản lý.'}
          </p>
        </div>
        <form onSubmit={submit} className="ops-date-bar">
          <DateInput id="from" label="Từ ngày" required value={range.from} onChange={(from) => setRange({ ...range, from })} />
          <DateInput id="to" label="Đến ngày" required value={range.to} onChange={(to) => setRange({ ...range, to })} />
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
            {isAdmin ? (
              <div className="ops-kpi ops-kpi--forest">
                <span className="ops-kpi__label">Doanh thu</span>
                <span className="ops-kpi__value">{formatVnd(revenue.totalRevenue)}</span>
              </div>
            ) : (
              <>
                <div className="ops-kpi ops-kpi--forest">
                  <span className="ops-kpi__label">Bạn được nhận</span>
                  <span className="ops-kpi__value">{formatVnd(revenue.partnerShare)}</span>
                </div>
                <div className="ops-kpi">
                  <span className="ops-kpi__label">Doanh thu tiền điện</span>
                  <span className="ops-kpi__value">{formatVnd(energyRevenue)}</span>
                </div>
              </>
            )}
            <div className="ops-kpi">
              <span className="ops-kpi__label">Số phiên</span>
              <span className="ops-kpi__value">{Number(revenue.totalSessions).toLocaleString('vi-VN')}</span>
            </div>
            <div className="ops-kpi">
              <span className="ops-kpi__label">{isAdmin ? 'Phí chiếm chỗ' : 'Điện đã bán'}</span>
              <span className="ops-kpi__value">
                {isAdmin ? formatVnd(revenue.idleFees) : soldKwh.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}
                {!isAdmin && <span className="ops-kpi__unit"> kWh</span>}
              </span>
            </div>
            {isAdmin && (
              <div className={`ops-kpi${revenue.unbilledEnergyKwh > 0 ? ' ops-kpi--warn' : ''}`}>
                <span className="ops-kpi__label">Điện công ty chịu</span>
                <span className="ops-kpi__value">
                  {Number(revenue.unbilledEnergyKwh ?? 0).toLocaleString('vi-VN', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
                  <span className="ops-kpi__unit"> kWh</span>
                </span>
              </div>
            )}
          </section>

          <div className="ops-summary-strip" aria-label="Thông số bổ sung">
            <span className="ops-chip ops-chip--neutral">
              {isAdmin ? `Phần đối tác: ${formatVnd(revenue.partnerShare)}` : `Tổng doanh thu: ${formatVnd(revenue.totalRevenue)}`}
            </span>
            <span className="ops-chip ops-chip--neutral">
              Phần công ty: {formatVnd(revenue.companyShare)} (gồm phí chiếm chỗ)
            </span>
            {!isAdmin && <span className="ops-chip ops-chip--neutral">Phí chiếm chỗ: {formatVnd(revenue.idleFees)}</span>}
            {revenue.walletTopups != null && (
              <span className="ops-chip ops-chip--neutral">
                Tiền nạp ví: {formatVnd(revenue.walletTopups)} (không phải doanh thu)
              </span>
            )}
            <span className="ops-chip ops-chip--neutral">
              {viDate(applied.from)} → {viDate(applied.to)}
            </span>
            {usage && (
              <Button
                variant="secondary"
                className="btn--sm ops-export"
                onClick={() => downloadReport({ revenue, stations: stationRevenue, usage: stationUsage, hours, range: applied, isAdmin, shares })}
              >
                Xuất file Excel
              </Button>
            )}
          </div>

          {!isAdmin && (
            <p className="form-note">
              Bạn được nhận = tiền điện của từng phiên × mức chia lưu lúc phiên bắt đầu. Phí chiếm chỗ thuộc công ty, không chia.
              {energyRevenue > 0 && revenue.partnerShare === 0 && ' Các phiên trong khoảng này có mức chia 0% nên chưa có tiền chia.'}
            </p>
          )}
        </>
      )}

      {usage && (
        <section className="ops-card" aria-label="Lượt sạc theo giờ">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Lượt sạc theo giờ trong ngày</h2>
            <span className={`ops-chip ${peak ? 'ops-chip--free' : 'ops-chip--neutral'}`}>
              {peak ? `Đông nhất: ${peak.hour}h (${peak.count} lượt)` : 'Chưa có lượt sạc'}
            </span>
          </div>
          {maxHour === 0 ? (
            <p className="ops-empty">Chưa có phiên sạc nào trong khoảng này.</p>
          ) : (
            <>
              <div className="ops-hour">
                <p className="form-note ops-hour-hint">Vuốt ngang để xem đủ 24 giờ.</p>
                <div className="ops-hour-wrap">
                  <ol className="hour-chart ops-hour-chart" aria-label="Số phiên sạc bắt đầu theo từng giờ">
                    {hours.map((h) => (
                      <li
                        key={h.hour}
                        className="hour-chart__col"
                        style={{ '--hour-ratio': h.count / maxHour }}
                        aria-label={`${h.hour} giờ: ${h.count} lượt`}
                      >
                        <span className="hour-chart__value" aria-hidden="true">{h.count > 0 ? h.count : ''}</span>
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
              </div>
              <p className="ops-card__foot form-note">
                Tính theo giờ bắt đầu phiên (giờ Việt Nam).
              </p>
            </>
          )}
        </section>
      )}

      {revenue && usage && (
        <>
          <section className="ops-card" aria-label={isAdmin ? 'Doanh thu theo trạm' : 'Phần bạn được nhận theo trạm'}>
            <div className="ops-card__head">
              <h2 className="ops-card__title">{isAdmin ? 'Doanh thu theo trạm' : 'Phần bạn được nhận theo trạm'}</h2>
            </div>
            {stationRevenue.length === 0 ? (
              <p className="ops-empty">Chưa có doanh thu.</p>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table ops-table--bars">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      <th scope="col">{isAdmin ? 'Doanh thu' : 'Bạn được nhận'}</th>
                      <th scope="col" className="num ops-table__opt">
                        Điện năng (kWh)
                      </th>
                      <th scope="col" className="num ops-table__opt">
                        {isAdmin ? 'Phần đối tác' : 'Mức chia hiện tại'}
                      </th>
                      <th scope="col" className="num ops-table__opt">
                        {isAdmin ? 'Phần công ty' : 'Doanh thu'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(allRevenue ? stationRevenue : stationRevenue.slice(0, TOP_STATIONS)).map((s) => (
                      <tr key={s.stationId}>
                        <td>
                          {s.stationName}
                          <div className="ops-table__sub">
                            <p>{Number(s.energyKwh ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} kWh</p>
                            <p>{isAdmin ? `Đối tác ${formatVnd(s.partnerShare)}` : `Mức chia hiện tại ${shareText(s.stationId)}`}</p>
                            <p>{isAdmin ? `Công ty ${formatVnd(s.companyShare)}` : `Doanh thu ${formatVnd(s.revenue)}`}</p>
                          </div>
                        </td>
                        <td className="bar-td">
                          <BarCell value={s[barKey]} max={stationRevenue[0][barKey]} label={formatVnd(s[barKey])} />
                        </td>
                        <td className="num ops-table__opt">
                          {Number(s.energyKwh ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 })}
                        </td>
                        <td className="num ops-table__opt">{isAdmin ? formatVnd(s.partnerShare) : shareText(s.stationId)}</td>
                        <td className="num ops-table__opt">{formatVnd(isAdmin ? s.companyShare : s.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <ShowAllStations total={stationRevenue.length} open={allRevenue} onToggle={() => setAllRevenue(!allRevenue)} />
          </section>

          <section className="ops-card" aria-label="Tỷ lệ sử dụng theo trạm">
            <div className="ops-card__head">
              <h2 className="ops-card__title">Tỷ lệ sử dụng theo trạm</h2>
            </div>
            {stationUsage.length === 0 ? (
              <p className="ops-empty">Chưa có lượt sạc.</p>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table ops-table--bars">
                  <thead>
                    <tr>
                      <th scope="col">Trạm</th>
                      <th scope="col">Lượt sạc (tỷ lệ)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(allUsage ? stationUsage : stationUsage.slice(0, TOP_STATIONS)).map((s) => (
                      <tr key={s.stationId}>
                        <td>{s.stationName}</td>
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
            <ShowAllStations total={stationUsage.length} open={allUsage} onToggle={() => setAllUsage(!allUsage)} />
          </section>
        </>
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
