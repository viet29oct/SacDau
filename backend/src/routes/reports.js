const { Router } = require('express');
const { query } = require('../db');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { vnDayRange } = require('../utils/vnTime');

const router = Router();

// Báo cáo: admin xem toàn hệ thống, owner chỉ xem các phiên bắt đầu lúc mình là đối tác của trạm, nên
// đổi đối tác không chuyển tiền cũ sang người mới (docs/contracts.md mục 4).
// Mọi câu truy vấn dùng chung 3 tham số: $1 from, $2 to (lọc theo thời điểm bắt đầu phiên),
// $3 ownerId (null = admin, không giới hạn).

// YYYY-MM-DD là cả ngày theo giờ VN: from lấy đầu ngày, to lấy hết ngày.
// Không xử lý riêng thì new Date('2026-11-30') là 00:00 UTC, lọc to=hôm nay ra gần như trống.
const DATE_START = /^(\d{4}-\d{2}-\d{2})(T.*)?$/;
const parseBound = (value, edge) => {
  if (!value) return null;
  // Sai gì cũng trả Invalid Date để báo chung một câu
  const match = typeof value === 'string' && DATE_START.exec(value);
  if (!match) return new Date(NaN);
  const year = Number(match[1].slice(0, 4));
  if (year < 2000 || year > 2100) return new Date(NaN);
  let day;
  try {
    // Kiểm cả chuỗi có giờ: new Date tự cuộn 2026-02-30T00:00:00Z sang tháng 3
    day = vnDayRange(match[1]);
  } catch {
    return new Date(NaN);
  }
  if (match[2]) return new Date(value);
  return edge === 'from' ? day.from : new Date(day.to.getTime() - 1);
};

// from/to tùy chọn, dạng ISO 8601 hoặc YYYY-MM-DD
const parseDateRange = (req) => {
  const { from, to } = req.query;
  const fromDate = parseBound(from, 'from');
  const toDate = parseBound(to, 'to');
  if ((from && Number.isNaN(fromDate.getTime())) || (to && Number.isNaN(toDate.getTime()))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'from/to phải là ngày ISO 8601 hoặc YYYY-MM-DD hợp lệ');
  }
  return { fromDate, toDate };
};

const scopeParams = (req) => {
  const { fromDate, toDate } = parseDateRange(req);
  return [fromDate, toDate, req.user.role === 'admin' ? null : req.user.id];
};

const SCOPE = '($3::int IS NULL OR cs.partner_id = $3)';
const inRange = (column) => `($1::timestamptz IS NULL OR ${column} >= $1) AND ($2::timestamptz IS NULL OR ${column} <= $2)`;
const SESSIONS_FROM = `
  FROM charging_sessions cs
  JOIN ports p ON p.id = cs.port_id
  JOIN stations s ON s.id = p.station_id`;
// Phần đối tác = tiền điện × % chia chụp lúc bắt đầu phiên. Làm tròn từng phiên để cộng tay ra đúng số.
// Phí chiếm chỗ không chia (docs/LUONG_NGHIEP_VU.md mục 3) nên nằm trọn ở phần công ty.
const PARTNER_SHARE = 'COALESCE(sum(ROUND(cs.energy_cost * cs.partner_share_percent / 100)), 0)';

const sumOf = async (sql, params) => Number((await query(sql, params)).rows[0].total ?? 0);
const splitRevenue = (row) => {
  const partnerShare = Number(row.partner_share);
  return { partnerShare, companyShare: Number(row.revenue) - partnerShare };
};
const round3 = (value) => Math.round(value * 1000) / 1000;

router.get(
  '/reports/revenue',
  authMiddleware,
  rbacMiddleware('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const params = scopeParams(req);
    // Doanh thu: phiên có chủ đã đóng (tiền điện + phí chiếm chỗ đã trừ vào ví)
    const closed = `cs.state = 'closed' AND cs.user_id IS NOT NULL AND ${inRange('cs.started_at')} AND ${SCOPE}`;

    const { rows: totals } = await query(
      `SELECT COALESCE(sum(cs.cost), 0) AS revenue, count(*) AS sessions, COALESCE(sum(cs.idle_fee), 0) AS idle_fees,
              ${PARTNER_SHARE} AS partner_share
       ${SESSIONS_FROM}
       WHERE ${closed}`,
      params,
    );
    const { rows: byStation } = await query(
      `SELECT p.station_id, s.name AS station_name, COALESCE(sum(cs.cost), 0) AS revenue,
              COALESCE(sum(GREATEST(cs.energy_kwh - cs.energy_start_kwh, 0)), 0) AS energy,
              ${PARTNER_SHARE} AS partner_share
       ${SESSIONS_FROM}
       WHERE ${closed}
       GROUP BY p.station_id, s.name ORDER BY p.station_id`,
      params,
    );
    // Điện mạch báo thêm sau khi phiên đã chốt (không thu được tiền) — mọi phiên, kể cả đã huỷ
    const unbilledEnergyKwh = await sumOf(
      `SELECT COALESCE(sum(cs.unbilled_energy_kwh), 0) AS total ${SESSIONS_FROM}
       WHERE ${inRange('cs.started_at')} AND ${SCOPE}`,
      params,
    );
    // Tiền nạp ví là tiền của toàn hệ thống, không gắn với trạm -> chỉ admin thấy
    const walletTopups =
      req.user.role === 'admin'
        ? await sumOf(
            `SELECT COALESCE(sum(pay.amount), 0) AS total FROM payments pay
             WHERE pay.purpose = 'wallet_topup' AND pay.status = 'success' AND ${inRange('pay.paid_at')}`,
            params.slice(0, 2),
          )
        : null;

    ok(res, {
      totalRevenue: Number(totals[0].revenue),
      totalSessions: Number(totals[0].sessions),
      idleFees: Number(totals[0].idle_fees),
      unbilledEnergyKwh: round3(unbilledEnergyKwh),
      walletTopups,
      ...splitRevenue(totals[0]),
      byStation: byStation.map((row) => ({
        stationId: row.station_id,
        stationName: row.station_name,
        revenue: Number(row.revenue),
        energyKwh: round3(Number(row.energy)),
        ...splitRevenue(row),
      })),
    });
  }),
);

router.get(
  '/reports/usage',
  authMiddleware,
  rbacMiddleware('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const params = scopeParams(req);
    // Phiên huỷ (mạch không nhận lệnh, không cắm súng) không phải lượt sạc
    const where = `cs.state <> 'cancelled' AND ${inRange('cs.started_at')} AND ${SCOPE}`;
    // Giờ trong ngày theo giờ Việt Nam
    const { rows: byHourRows } = await query(
      `SELECT EXTRACT(HOUR FROM cs.started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::int AS hour, count(*) AS count
       ${SESSIONS_FROM}
       WHERE ${where}
       GROUP BY hour ORDER BY hour`,
      params,
    );
    const { rows: byStationRows } = await query(
      `SELECT p.station_id, s.name AS station_name, count(*) AS count ${SESSIONS_FROM}
       WHERE ${where}
       GROUP BY p.station_id, s.name ORDER BY p.station_id`,
      params,
    );

    ok(res, {
      byHour: byHourRows.map((row) => ({ hour: row.hour, count: Number(row.count) })),
      byStation: byStationRows.map((row) => ({
        stationId: row.station_id,
        stationName: row.station_name,
        count: Number(row.count),
      })),
    });
  }),
);

module.exports = router;
