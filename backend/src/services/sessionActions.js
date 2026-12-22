const { withTransaction } = require('../db/transaction');
const { AppError } = require('../utils/http');
const rules = require('../config/rules');
const wallet = require('./wallet');
const pricing = require('./pricing');
const deviceCommands = require('./deviceCommands');
const { isPortOnline } = require('./stations');
const { closeHold, findActiveHold } = require('./bookings');

// Tài xế bắt đầu / dừng sạc (docs/LUONG_NGHIEP_VU.md, contracts.md mục 4). Mỗi hàm 1 transaction,
// khoá theo thứ tự cổng → lượt giữ → phiên → ví, cùng thứ tự với engine. Lệnh MQTT do route gửi sau khi commit.

const portUnavailable = () => new AppError(409, 'PORT_UNAVAILABLE', 'Cổng đang bận, bảo trì hoặc mất kết nối');
const hasOtherSession = (sessionId) =>
  new AppError(409, 'SESSION_ACTION_NOT_ALLOWED', 'Bạn đang có phiên sạc khác chưa kết thúc', { sessionId });

const startSession = (user, { portCode, amountLimit }) =>
  withTransaction(async (client) => {
    const dash = portCode.lastIndexOf('-');
    const stationCode = portCode.slice(0, dash);
    const portNumber = Number(portCode.slice(dash + 1));

    const { rows: portRows } = await client.query(
      `SELECT p.*, s.code AS station_code, s.is_active AS station_is_active,
              s.owner_id AS station_owner_id, s.partner_share_per_kwh
       FROM ports p JOIN stations s ON s.id = p.station_id
       WHERE s.code = $1 AND p.port_number = $2
       FOR UPDATE OF p`,
      [stationCode, portNumber],
    );
    const port = portRows[0];
    if (!port) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
    if (!port.station_is_active) throw new AppError(409, 'STATION_NOT_OPERATIONAL', 'Trạm đã ngừng hoạt động');

    // Cổng idle (chưa cắm súng) vẫn cho bắt đầu: mạch tự chờ cắm 120 giây
    const { rows: busy } = await client.query(
      'SELECT 1 FROM charging_sessions WHERE port_id = $1 AND ended_at IS NULL LIMIT 1',
      [port.id],
    );
    if (port.service_status === 'maintenance' || port.status === 'fault' || !isPortOnline(port.last_seen_at) || busy[0]) {
      throw portUnavailable();
    }
    const now = new Date();
    const hold = await findActiveHold(client, port.id, now);
    if (hold && hold.user_id !== user.id) {
      throw new AppError(409, 'PORT_RESERVED', 'Cổng đang được người khác giữ', { reservedUntil: hold.end_time });
    }

    const { rows: mine } = await client.query(
      'SELECT id FROM charging_sessions WHERE user_id = $1 AND ended_at IS NULL LIMIT 1',
      [user.id],
    );
    if (mine[0]) throw hasOtherSession(mine[0].id);

    const { balance } = await wallet.lockUser(client, user.id);
    if (balance < rules.MIN_BALANCE_VND) {
      throw new AppError(409, 'INSUFFICIENT_BALANCE', 'Số dư dưới 20.000đ, hãy nạp thêm', {
        balance,
        minBalance: rules.MIN_BALANCE_VND,
        minTopup: wallet.topupLimits(balance).minTopup,
      });
    }

    // Chỉ đọc, không khoá: huỷ lượt ở cổng khác phải khoá cổng đó, làm trong transaction này sẽ có thể
    // khoá chéo với người đang thao tác ở cổng kia. Route huỷ sau khi commit.
    const { rows: otherHold } = await client.query(
      "SELECT id FROM bookings WHERE user_id = $1 AND port_id <> $2 AND status = 'confirmed' AND end_time > $3 LIMIT 1",
      [user.id, port.id, now],
    );

    // Giá chụp lúc bắt đầu: đổi bảng giá giữa phiên không ảnh hưởng phiên đang chạy
    const unitPrice = await pricing.priceForPower(client, port.max_power_kw);
    const limit = Math.min(amountLimit ?? rules.DEFAULT_AMOUNT_LIMIT_VND, balance);
    const maxEnergyKwh = pricing.maxEnergyFor(limit, unitPrice);

    // Chụp như đơn giá; trạm công ty tự vận hành thì không chia cho ai
    const partnerShare = port.station_owner_id ? port.partner_share_per_kwh : 0;

    let session;
    try {
      const { rows } = await client.query(
        `INSERT INTO charging_sessions
           (user_id, port_id, state, started_at, energy_kwh, energy_start_kwh, unit_price, amount_limit, max_energy_kwh,
            partner_share_per_kwh)
         VALUES ($1, $2, 'starting', now(), 0, 0, $3, $4, $5, $6)
         RETURNING *`,
        [user.id, port.id, unitPrice, limit, maxEnergyKwh, partnerShare],
      );
      [session] = rows;
    } catch (err) {
      if (err?.code === '23505' && err.constraint === 'charging_sessions_one_open_per_port') throw portUnavailable();
      if (err?.code === '23505' && err.constraint === 'charging_sessions_one_open_per_user') throw hasOtherSession(null);
      throw err;
    }

    const usedHold = hold ? await closeHold(client, { hold, port, status: 'completed' }, now) : null;
    const command = await deviceCommands.createCommand(client, {
      port,
      sessionId: session.id,
      action: 'start',
      requestedBy: user.id,
      extra: { maxEnergyKwh, maxPowerKw: Number(port.max_power_kw) },
    });
    return { session, command, usedHold, otherHoldId: otherHold[0]?.id ?? null };
  });

const stopSession = (user, sessionId) =>
  withTransaction(async (client) => {
    const { rows: ref } = await client.query('SELECT port_id FROM charging_sessions WHERE id = $1', [sessionId]);
    if (!ref[0]) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy phiên sạc');

    const { rows: portRows } = await client.query(
      `SELECT p.*, s.code AS station_code, s.owner_id
       FROM ports p JOIN stations s ON s.id = p.station_id
       WHERE p.id = $1
       FOR UPDATE OF p`,
      [ref[0].port_id],
    );
    const port = portRows[0];
    const { rows } = await client.query('SELECT * FROM charging_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    const session = rows[0];

    const allowed =
      user.role === 'admin' ||
      (user.role === 'driver' && session.user_id === user.id) ||
      (user.role === 'owner' && port.owner_id === user.id);
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền với phiên này');

    if (session.state !== 'starting' && session.state !== 'charging') {
      throw new AppError(409, 'SESSION_ACTION_NOT_ALLOWED', 'Phiên đã dừng hoặc đã kết thúc');
    }
    // Bấm Dừng lần nữa khi lệnh trước còn chờ: không gửi thêm lệnh
    if (session.stop_requested_at) return { session, command: null };

    const { rows: updated } = await client.query(
      'UPDATE charging_sessions SET stop_requested_at = now() WHERE id = $1 RETURNING *',
      [session.id],
    );
    const command = await deviceCommands.createCommand(client, {
      port,
      sessionId: session.id,
      action: 'stop',
      stopCause: user.role === 'driver' ? 'user' : 'staff',
      requestedBy: user.id,
    });
    return { session: updated[0], command };
  });

module.exports = { startSession, stopSession };
