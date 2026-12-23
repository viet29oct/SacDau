const { withTransaction } = require('../db/transaction');
const deviceCommands = require('./deviceCommands');
const notify = require('./notify');

// Lượt giữ trụ (docs/LUONG_NGHIEP_VU.md mục 4). Mọi transaction khoá theo thứ tự
// cổng → lượt giữ → phiên → user, nên hàm nào đụng bookings cũng phải khoá cổng trước.

const BOOKING_SELECT = `
  SELECT b.*, p.port_number, s.id AS station_id, s.name AS station_name, s.code AS station_code,
         s.owner_id AS station_owner_id
  FROM bookings b
  JOIN ports p ON p.id = b.port_id
  JOIN stations s ON s.id = p.station_id`;

// Object Booking theo docs/contracts.md mục 3; row lấy từ BOOKING_SELECT
const toBooking = (row) => ({
  id: row.id,
  userId: row.user_id,
  portId: row.port_id,
  stationId: row.station_id,
  stationName: row.station_name,
  portCode: `${row.station_code}-${row.port_number}`,
  startTime: row.start_time,
  endTime: row.end_time,
  status: row.status,
  cancelReason: row.cancel_reason,
  createdAt: row.created_at,
});

const lockPort = async (client, portId) => {
  const { rows } = await client.query(
    `SELECT p.*, s.code AS station_code, s.owner_id AS station_owner_id, s.is_active AS station_is_active
     FROM ports p JOIN stations s ON s.id = p.station_id
     WHERE p.id = $1
     FOR UPDATE OF p`,
    [portId],
  );
  const port = rows[0];
  if (!port) return null;
  // Đọc lại trạm sau khi có khoá, như startSession
  const { rows: stationRows } = await client.query('SELECT is_active FROM stations WHERE id = $1', [port.station_id]);
  port.station_is_active = stationRows[0].is_active;
  return port;
};

// Lượt còn hiệu lực trên cổng. Lượt đã quá giờ mà job chưa kịp đóng coi như không còn.
const findActiveHold = async (client, portId, now = new Date()) => {
  const { rows } = await client.query(
    "SELECT * FROM bookings WHERE port_id = $1 AND status = 'confirmed' AND end_time > $2 FOR UPDATE",
    [portId, now],
  );
  return rows[0] ?? null;
};

// Đóng 1 lượt giữ. Người gọi đã khoá cổng và lượt giữ; port cần id, port_number, station_code.
// Trả null khi lượt đã được đóng trước đó.
const closeHold = async (client, { hold, port, status, reason = null, closedBy = null }, now = new Date()) => {
  const { rows } = await client.query(
    `UPDATE bookings
     SET status = $2::text, cancel_reason = $3, cancelled_by = $4,
         cancelled_at = CASE WHEN $2::text = 'cancelled' THEN $5::timestamptz END
     WHERE id = $1 AND status = 'confirmed'
     RETURNING *`,
    [hold.id, status, reason, closedBy, now],
  );
  if (!rows[0]) return null;
  // Job đóng lượt quá giờ có thể chạy sau khi người khác đã giữ lại cổng: LED của lượt mới phải sáng tiếp
  const { rows: next } = await client.query(
    "SELECT end_time FROM bookings WHERE port_id = $1 AND status = 'confirmed' AND end_time > $2 LIMIT 1",
    [port.id, now],
  );
  const reservedUntil = next[0]?.end_time ?? null;
  // completed = người giữ bắt đầu sạc, lệnh start đã tắt LED
  const command =
    status === 'completed' || reservedUntil
      ? null
      : await deviceCommands.createCommand(client, { port, action: 'release', requestedBy: closedBy }, now);
  return { hold: rows[0], port, command, reservedUntil };
};

// Huỷ theo id trong transaction riêng. Trả null khi lượt không còn hiệu lực; allowOverdue thì lượt quá giờ
// mà job chưa đóng vẫn huỷ được.
const cancelHoldById = (bookingId, { reason = null, closedBy = null, allowOverdue = false } = {}, now = new Date()) =>
  withTransaction(async (client) => {
    const { rows } = await client.query('SELECT port_id FROM bookings WHERE id = $1', [bookingId]);
    if (!rows[0]) return null;
    const port = await lockPort(client, rows[0].port_id);
    const { rows: holds } = await client.query(
      "SELECT * FROM bookings WHERE id = $1 AND status = 'confirmed' AND ($2 OR end_time > $3) FOR UPDATE",
      [bookingId, allowOverdue, now],
    );
    if (!holds[0]) return null;
    return closeHold(client, { hold: holds[0], port, status: 'cancelled', reason, closedBy }, now);
  });

// Gọi SAU khi commit, với kết quả khác null của closeHold / cancelHoldById
const announceHoldClosed = ({ port, command, reservedUntil }) => {
  if (command) deviceCommands.dispatch([command]);
  notify.portHoldChanged({ stationCode: port.station_code, portId: port.id, reservedUntil });
};

module.exports = {
  BOOKING_SELECT,
  toBooking,
  lockPort,
  findActiveHold,
  closeHold,
  cancelHoldById,
  announceHoldClosed,
};
