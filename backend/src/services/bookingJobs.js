const pool = require('../db');
const { withTransaction } = require('../db/transaction');
const { logger } = require('../logger');
const { announceHoldClosed, closeHold, lockPort } = require('./bookings');
const deviceCommands = require('./deviceCommands');
const { isPortOnline } = require('./stations');

const expireOne = (bookingId, portId, now) =>
  withTransaction(async (client) => {
    const port = await lockPort(client, portId);
    const { rows } = await client.query("SELECT * FROM bookings WHERE id = $1 AND status = 'confirmed' FOR UPDATE", [
      bookingId,
    ]);
    if (!rows[0]) return null;
    // Người giữ đã bấm sạc (ở cổng này hoặc cổng khác) trước khi hết giờ, đang chờ có điện: đợi phiên có
    // kết quả rồi mới đóng, không thì lượt này bị tính là giữ mà không sạc
    const { rows: starting } = await client.query(
      "SELECT 1 FROM charging_sessions WHERE user_id = $1 AND state = 'starting' AND started_at < $2",
      [rows[0].user_id, rows[0].end_time],
    );
    if (starting[0]) return null;
    // Trụ hỏng thì tài xế không sạc được, nên không tính vào số phút giữ mà không sạc
    const portDown = port.status === 'fault' || !isPortOnline(port.last_seen_at, now.getTime());
    const outcome = portDown
      ? { status: 'cancelled', reason: 'Trụ lỗi hoặc mất kết nối khi hết giờ giữ' }
      : { status: 'no_show', reason: 'Hết giờ giữ trụ' };
    return closeHold(client, { hold: rows[0], port, ...outcome }, now);
  });

const expireHolds = async ({ now = new Date() } = {}) => {
  const { rows } = await pool.query(
    "SELECT id, port_id FROM bookings WHERE status = 'confirmed' AND end_time <= $1 ORDER BY end_time LIMIT 100",
    [now],
  );
  const result = { expired: [], cancelled: [] };
  for (const { id, port_id: portId } of rows) {
    let closed;
    try {
      closed = await expireOne(id, portId, now);
    } catch (err) {
      logger.error({ err, bookingId: id }, 'Lượt giữ hết hạn: xử lý lỗi');
      continue;
    }
    if (!closed) continue;
    (closed.hold.status === 'no_show' ? result.expired : result.cancelled).push(id);
    announceHoldClosed(closed);
  }
  return result;
};

// Mạch khởi động lại thì quên đèn giữ trụ mà bản tin status không cho biết. Gửi lại đúng lệnh reserve cũ:
// mạch vẫn nhớ commandId thì chỉ trả ack, mạch vừa khởi động lại thì bật đèn. Cổng có phiên chưa đóng thì
// bỏ qua vì lệnh start đã tắt đèn.
const resendReserves = async ({ now = new Date() } = {}) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (b.id) s.code AS "stationCode", c.payload
     FROM bookings b
     JOIN ports p ON p.id = b.port_id
     JOIN stations s ON s.id = p.station_id
     JOIN device_commands c ON c.port_id = b.port_id AND c.action = 'reserve' AND c.created_at >= b.start_time
     WHERE b.status = 'confirmed' AND b.end_time > $1
       AND NOT EXISTS (SELECT 1 FROM charging_sessions cs WHERE cs.port_id = b.port_id AND cs.ended_at IS NULL)
     ORDER BY b.id, c.created_at DESC`,
    [now],
  );
  deviceCommands.dispatch(rows);
  return { sent: rows.length };
};

module.exports = { expireHolds, resendReserves };
