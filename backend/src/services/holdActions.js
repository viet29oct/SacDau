const { withTransaction } = require('../db/transaction');
const { AppError } = require('../utils/http');
const rules = require('../config/rules');
const wallet = require('./wallet');
const deviceCommands = require('./deviceCommands');
const { findActiveHold, lockPort } = require('./bookings');
const { isPortOnline } = require('./stations');

// Tài xế giữ trụ (docs/LUONG_NGHIEP_VU.md mục 4). Lệnh MQTT và port:hold do route gửi sau khi commit.

const holdConflict = () => new AppError(409, 'BOOKING_CONFLICT', 'Cổng này vừa có người giữ');
const alreadyHolding = (details) =>
  new AppError(409, 'BOOKING_LIMIT_REACHED', 'Mỗi người chỉ giữ 1 trụ một lúc', details);

const createHold = (user, { portId }, now = new Date()) =>
  withTransaction(async (client) => {
    const port = await lockPort(client, portId);
    if (!port) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
    if (!port.station_is_active) throw new AppError(409, 'STATION_NOT_OPERATIONAL', 'Trạm đã ngừng hoạt động');

    const { rows: busy } = await client.query(
      'SELECT 1 FROM charging_sessions WHERE port_id = $1 AND ended_at IS NULL LIMIT 1',
      [port.id],
    );
    if (
      port.service_status === 'maintenance' ||
      port.status !== 'idle' ||
      !isPortOnline(port.last_seen_at, now.getTime()) ||
      busy[0]
    ) {
      throw new AppError(409, 'PORT_UNAVAILABLE', 'Chỉ giữ được cổng đang trống và có kết nối');
    }

    const hold = await findActiveHold(client, port.id, now);
    if (hold && hold.user_id !== user.id) throw holdConflict();

    // Khoá user trước khi kiểm các luật theo người: 2 yêu cầu cùng lúc của 1 người không cùng lọt
    const { balance } = await wallet.lockUser(client, user.id);

    const { rows: mySessions } = await client.query(
      'SELECT id FROM charging_sessions WHERE user_id = $1 AND ended_at IS NULL LIMIT 1',
      [user.id],
    );
    if (mySessions[0]) {
      throw new AppError(409, 'SESSION_ACTION_NOT_ALLOWED', 'Bạn đang có phiên sạc chưa kết thúc', {
        sessionId: mySessions[0].id,
      });
    }

    const { rows: myHolds } = await client.query(
      "SELECT id FROM bookings WHERE user_id = $1 AND status = 'confirmed' AND end_time > $2 LIMIT 1",
      [user.id, now],
    );
    if (myHolds[0]) throw alreadyHolding({ bookingId: myHolds[0].id });

    // Lượt quá giờ mà job chưa đóng cũng tính
    const { rows: expired } = await client.query(
      `SELECT count(*)::int AS n FROM bookings
       WHERE user_id = $1 AND end_time > $2::timestamptz - interval '24 hours'
         AND (status = 'no_show' OR (status = 'confirmed' AND end_time <= $2))`,
      [user.id, now],
    );
    if (expired[0].n >= rules.MAX_EXPIRED_HOLDS_24H) {
      throw new AppError(
        409,
        'BOOKING_LIMIT_REACHED',
        'Bạn đã để hết hạn 3 lượt giữ trong 24 giờ, hãy thử lại sau',
      );
    }

    if (balance < rules.MIN_BALANCE_VND) {
      throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Số dư dưới 20.000đ, hãy nạp thêm', {
        balance,
        minBalance: rules.MIN_BALANCE_VND,
        minTopup: wallet.topupLimits(balance).minTopup,
      });
    }

    let booking;
    try {
      const { rows } = await client.query(
        `INSERT INTO bookings (user_id, port_id, start_time, end_time, status)
         VALUES ($1, $2, $3, $4, 'confirmed') RETURNING *`,
        [user.id, port.id, now, new Date(now.getTime() + rules.HOLD_MINUTES * rules.MINUTE_MS)],
      );
      [booking] = rows;
    } catch (err) {
      if (err?.code === '23P01' && err.constraint === 'bookings_no_overlap_port') throw holdConflict();
      if (err?.code === '23P01' && err.constraint === 'bookings_no_overlap_user') throw alreadyHolding();
      throw err;
    }

    const command = await deviceCommands.createCommand(
      client,
      { port, action: 'reserve', requestedBy: user.id },
      now,
    );
    return { bookingId: booking.id, endTime: booking.end_time, port, command };
  });

module.exports = { createHold };
