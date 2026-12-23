const { Router } = require('express');
const { query } = require('../db');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { parseId } = require('../utils/ids');
const { parseBody } = require('../validation/validate');
const { cancelBookingSchema, createBookingSchema } = require('../validation/schemas');
const { BOOKING_SELECT, announceHoldClosed, cancelHoldById, toBooking } = require('../services/bookings');
const { createHold } = require('../services/holdActions');
const deviceCommands = require('../services/deviceCommands');
const notify = require('../services/notify');

const router = Router();

const bookingNotFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy lượt giữ trụ');
const parseBookingId = (raw) => {
  const id = parseId(raw);
  if (!id) throw bookingNotFound();
  return id;
};
const loadBooking = async (id) => (await query(`${BOOKING_SELECT} WHERE b.id = $1`, [id])).rows[0];

// POST /bookings { portId } — tài xế giữ 1 cổng đang trống trong 30 phút
router.post(
  '/bookings',
  authMiddleware,
  rbacMiddleware('driver'),
  asyncHandler(async (req, res) => {
    const body = parseBody(createBookingSchema, req.body);
    const { bookingId, endTime, port, command } = await createHold(req.user, body);
    deviceCommands.dispatch([command]);
    notify.portHoldChanged({ stationCode: port.station_code, portId: port.id, reservedUntil: endTime });
    ok(res, toBooking(await loadBooking(bookingId)), 201);
  }),
);

// GET /bookings/me — 50 lượt giữ mới nhất của người gọi
router.get(
  '/bookings/me',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${BOOKING_SELECT} WHERE b.user_id = $1 ORDER BY b.id DESC LIMIT 50`, [req.user.id]);
    ok(res, rows.map(toBooking));
  }),
);

// PATCH /bookings/:id/cancel { reason? } — người giữ, đối tác của trạm hoặc admin
router.patch(
  '/bookings/:id/cancel',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseBookingId(req.params.id);
    const row = await loadBooking(id);
    if (!row) throw bookingNotFound();
    const allowed =
      req.user.role === 'admin' || req.user.id === row.user_id || req.user.id === row.station_owner_id;
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền với lượt giữ này');

    const body = parseBody(cancelBookingSchema, req.body ?? {});
    const closed = await cancelHoldById(id, { reason: body.reason ?? null, closedBy: req.user.id });
    if (!closed) throw new AppError(400, 'BOOKING_CANCEL_NOT_ALLOWED', 'Lượt giữ đã kết thúc');
    announceHoldClosed(closed);
    ok(res, toBooking(await loadBooking(id)));
  }),
);

module.exports = router;
