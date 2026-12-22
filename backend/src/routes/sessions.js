const { Router } = require('express');
const { query } = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware, assertOwnerOrAdmin } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { parseBody } = require('../validation/validate');
const { forceCloseSchema, startSessionSchema } = require('../validation/schemas');
const { logAudit } = require('../services/audit');
const { logger } = require('../logger');
const rules = require('../config/rules');
const { SESSION_SELECT, toChargingSession } = require('../services/chargingSessions');
const { findStationRowById, isPortOnline, stationNotFoundError } = require('../services/stations');
const { closeAtLastReading } = require('../services/sessionClose');
const { startSession, stopSession } = require('../services/sessionActions');
const { announceHoldClosed, cancelHoldById } = require('../services/bookings');
const deviceCommands = require('../services/deviceCommands');
const notify = require('../services/notify');

const router = Router();

const parseSessionId = (raw) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy phiên sạc');
  return id;
};

const notAllowed = (message, details) => new AppError(409, 'SESSION_ACTION_NOT_ALLOWED', message, details);

// Đọc lại phiên kèm tên trạm, mã cổng (dòng RETURNING của INSERT/UPDATE không có các cột này)
const loadSession = async (id) => (await query(`${SESSION_SELECT} WHERE cs.id = $1`, [id])).rows[0];

// Phiên đã tạo xong nên lỗi ở đây không được làm hỏng response; lượt giữ còn sót thì job hết hạn dọn
const releaseOtherHold = async (id, userId) => {
  try {
    const closed = await cancelHoldById(id, { reason: 'Đã bắt đầu sạc ở cổng khác', closedBy: userId });
    if (closed) announceHoldClosed(closed);
  } catch (err) {
    logger.error({ err, bookingId: id }, 'không huỷ được lượt giữ ở cổng khác');
  }
};

// POST /sessions { portCode, amountLimit? } — tài xế quét QR ở cổng rồi bấm Bắt đầu.
// Tạo phiên starting và gửi lệnh start xuống mạch; điện chỉ có khi mạch nhận lệnh.
router.post(
  '/sessions',
  authMiddleware,
  rbacMiddleware('driver'),
  asyncHandler(async (req, res) => {
    const body = parseBody(startSessionSchema, req.body);
    const { session, command, usedHold, otherHoldId } = await startSession(req.user, body);
    deviceCommands.dispatch([command]);
    if (usedHold) announceHoldClosed(usedHold);
    if (otherHoldId) await releaseOtherHold(otherHoldId, req.user.id);
    const result = toChargingSession(await loadSession(session.id));
    notify.sessionUpdated(result);
    ok(res, result, 201);
  }),
);

// POST /sessions/:id/stop — chủ phiên, đối tác của trạm hoặc admin. 202: lệnh đã gửi, phiên chốt
// khi mạch báo finished (hoặc khi lệnh hết hạn mà mạch im).
router.post(
  '/sessions/:id/stop',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseSessionId(req.params.id);
    const { session, command } = await stopSession(req.user, id);
    if (command) deviceCommands.dispatch([command]);
    const result = toChargingSession(await loadSession(session.id));
    notify.sessionUpdated(result);
    ok(res, result, 202);
  }),
);

// GET /sessions/me — lịch sử phiên sạc + chi phí của chính tài xế
router.get(
  '/sessions/me',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${SESSION_SELECT} WHERE cs.user_id = $1 ORDER BY cs.started_at DESC`, [req.user.id]);
    ok(res, rows.map(toChargingSession));
  }),
);

// GET /sessions/:id — chủ phiên, quản lý của trạm chứa cổng, hoặc admin
router.get(
  '/sessions/:id',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseSessionId(req.params.id);
    const { rows } = await query(
      `${SESSION_SELECT}
       WHERE cs.id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy phiên sạc');

    const { rows: ownerRows } = await query(
      'SELECT s.owner_id FROM ports p JOIN stations s ON s.id = p.station_id WHERE p.id = $1',
      [row.port_id],
    );
    const isAdmin = req.user.role === 'admin';
    const isStationOwner = req.user.id === ownerRows[0]?.owner_id;
    const isSessionDriver = row.user_id !== null && req.user.id === row.user_id;
    if (!isAdmin && !isStationOwner && !isSessionDriver) {
      throw new AppError(403, 'FORBIDDEN', 'Không có quyền xem phiên sạc này');
    }
    ok(res, toChargingSession(row));
  }),
);

// GET /stations/:id/sessions — chỉ owner được phân công hoặc admin (lịch sử vận hành/doanh thu trạm)
router.get(
  '/stations/:id/sessions',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const stationId = Number(req.params.id);
    if (!Number.isInteger(stationId) || stationId <= 0) throw stationNotFoundError();
    const station = await findStationRowById(stationId);
    if (!station) throw stationNotFoundError();
    assertOwnerOrAdmin(req.user, station.owner_id);

    const { rows } = await query(
      `${SESSION_SELECT} WHERE p.station_id = $1 ORDER BY cs.started_at DESC`,
      [stationId],
    );
    ok(res, rows.map(toChargingSession));
  }),
);

// POST /sessions/:id/force-close { energyKwh, note } — admin đóng phiên đang sạc khi mạch mất kết nối
// hoặc phiên đang chờ kiểm tra. Chặn dưới: không nhỏ hơn số đo cuối (không xoá tiền điện đã sạc).
// Chặn trên: số đo cuối + công suất cổng × thời gian mất tín hiệu, không vượt giới hạn tiền của phiên.
router.post(
  '/sessions/:id/force-close',
  authMiddleware,
  rbacMiddleware('admin'),
  asyncHandler(async (req, res) => {
    const id = parseSessionId(req.params.id);
    const { energyKwh, note } = parseBody(forceCloseSchema, req.body);
    const now = new Date();

    const { closed, wallet, before } = await withTransaction(async (client) => {
      // Khoá cổng trước rồi mới khoá phiên, cùng thứ tự với engine
      const { rows: ref } = await client.query('SELECT port_id FROM charging_sessions WHERE id = $1', [id]);
      if (!ref[0]) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy phiên sạc');
      const { rows: portRows } = await client.query('SELECT * FROM ports p WHERE p.id = $1 FOR UPDATE OF p', [
        ref[0].port_id,
      ]);
      const port = portRows[0];
      const { rows } = await client.query('SELECT * FROM charging_sessions WHERE id = $1 FOR UPDATE', [id]);
      const session = rows[0];
      if (session.state !== 'charging') throw notAllowed('Chỉ đóng tay phiên đang sạc');

      if (isPortOnline(port.last_seen_at, now.getTime()) && !session.needs_review) {
        throw notAllowed('Chỉ đóng tay khi cổng mất kết nối hoặc phiên đang chờ kiểm tra');
      }

      const minEnergy = Number(session.energy_kwh);
      const lostSince = new Date(port.last_seen_at ?? session.started_at).getTime();
      const lostHours = Math.max(now.getTime() - lostSince, 0) / (60 * 60 * 1000);
      const limit = session.max_energy_kwh === null ? Infinity : Number(session.max_energy_kwh);
      const maxEnergy =
        Math.round(
          Math.min(minEnergy + Number(port.max_power_kw) * lostHours + rules.ENERGY_TOLERANCE_KWH, limit) * 1000,
        ) / 1000;
      if (energyKwh < minEnergy || energyKwh > maxEnergy) {
        throw notAllowed(`Số kWh phải nằm trong khoảng ${minEnergy} - ${maxEnergy}`, {
          minEnergyKwh: minEnergy,
          maxEnergyKwh: maxEnergy,
        });
      }

      const result = await closeAtLastReading(client, session, { now, endReason: 'manual_close', finalEnergy: energyKwh });
      if (!result.session) throw notAllowed('Phiên vừa được thiết bị đóng');
      return { closed: result.session, wallet: result.wallet, before: minEnergy };
    });

    await logAudit(req.user.id, 'session.force_close', { sessionId: id, energyBefore: before, energyKwh, note });
    const session = toChargingSession(await loadSession(closed.id));
    notify.sessionUpdated(session);
    if (wallet) notify.walletUpdated({ userId: closed.user_id, ...wallet });
    ok(res, session);
  }),
);

module.exports = router;
