// Object ChargingSession chuẩn theo docs/contracts.md mục 3 (luồng 2 chiều, bản 20/12/2026).
// Kèm tên trạm + mã cổng để trang lịch sử không phải gọi thêm API.
const SESSION_SELECT = `
  SELECT cs.*, s.id AS station_id, s.name AS station_name, s.code AS station_code, p.port_number
  FROM charging_sessions cs
  JOIN ports p ON p.id = cs.port_id
  JOIN stations s ON s.id = p.station_id`;

// Điều kiện "phiên đã đóng mà tài xế còn nợ" — dùng chặn đặt chỗ mới (UNPAID_SESSION_EXISTS).
// Phiên đã trừ vào ví (luồng 2 chiều, hoặc phiên cũ chuyển vào ví lúc migrate) không còn nợ.
const UNPAID_SESSION_CONDITION = `
  cs.ended_at IS NOT NULL
  AND cs.user_id IS NOT NULL
  AND cs.cost - cs.deposit_applied > 0
  AND NOT EXISTS (SELECT 1 FROM wallet_transactions wt WHERE wt.session_id = cs.id)
  AND NOT EXISTS (
    SELECT 1 FROM payments p
    WHERE p.charging_session_id = cs.id AND p.purpose = 'session'
      AND p.status = 'success' AND p.refund_status IS NULL
  )`;

const num = (value) => (value === null || value === undefined ? null : Number(value));
const round3 = (value) => Math.round(value * 1000) / 1000;

// energyKwh tính tiền = số đo lớn nhất của thiết bị - mốc lúc mở phiên (energy_start_kwh)
const billedEnergy = (row) => Math.max(round3((num(row.energy_kwh) ?? 0) - (num(row.energy_start_kwh) ?? 0)), 0);

// Dòng lấy từ UPDATE ... RETURNING (engine, job) không có cột trạm -> stationId/stationName/portCode null
const toChargingSession = (row) => {
  const ended = row.ended_at !== null && row.ended_at !== undefined;
  const running = row.state === 'starting' || row.state === 'charging';
  return {
    id: row.id,
    userId: row.user_id ?? null,
    portId: row.port_id,
    stationId: row.station_id ?? null,
    stationName: row.station_name ?? null,
    portCode: row.station_code ? `${row.station_code}-${row.port_number}` : null,
    state: row.state,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    endedAt: row.ended_at ?? null,
    stopRequestedAt: row.stop_requested_at ?? null,
    unitPrice: num(row.unit_price),
    amountLimit: num(row.amount_limit),
    maxEnergyKwh: num(row.max_energy_kwh),
    energyKwh: billedEnergy(row),
    energyCost: running ? null : num(row.energy_cost),
    idleMinutes: ended ? row.idle_minutes ?? 0 : null,
    idleFee: ended ? num(row.idle_fee) ?? 0 : null,
    cost: ended ? num(row.cost) : null,
    needsReview: Boolean(row.needs_review),
    endReason: row.end_reason ?? null,
  };
};

module.exports = { SESSION_SELECT, UNPAID_SESSION_CONDITION, billedEnergy, toChargingSession };
