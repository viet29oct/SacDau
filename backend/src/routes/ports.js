const { Router } = require('express');
const { query } = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware, assertOwnerOrAdmin } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { parseBody } = require('../validation/validate');
const { portServiceSchema, portPowerSchema } = require('../validation/schemas');
const { logAudit } = require('../services/audit');
const { PORT_SELECT, findPortWithStation, findStationRowById, toPort } = require('../services/stations');
const { BOOKING_SELECT, toBooking } = require('../services/bookings');

const router = Router();

const portNotFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
const parsePortId = (raw) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw portNotFound();
  return id;
};
const loadPort = async (id) => (await query(`${PORT_SELECT} WHERE p.id = $1`, [id])).rows[0];

// GET /ports/by-code/:code — công khai, trang quét QR ở cổng (vd ST01-1). Mã phân biệt hoa/thường,
// frontend tự đổi sang chữ hoa. Trạm ngừng hoạt động coi như không có cổng.
router.get(
  '/ports/by-code/:code',
  asyncHandler(async (req, res) => {
    const match = /^([A-Za-z0-9_]+)-(\d+)$/.exec(String(req.params.code));
    if (!match) throw portNotFound();
    const { rows } = await query(`${PORT_SELECT} WHERE s.code = $1 AND p.port_number = $2 AND s.is_active`, [
      match[1],
      Number(match[2]),
    ]);
    if (!rows[0]) throw portNotFound();
    const station = await findStationRowById(rows[0].station_id);
    ok(res, {
      port: toPort(rows[0]),
      station: { id: station.id, name: station.name, location: { lat: Number(station.lat), lng: Number(station.lng) } },
    });
  }),
);

// PATCH /ports/:id { maxPowerKw } (chỉ admin) — công suất quyết định bậc giá; cổng đang có phiên thì
// chưa cho đổi để giá và giới hạn kWh của phiên đó khớp với cổng.
router.patch(
  '/ports/:id',
  authMiddleware,
  rbacMiddleware('admin'),
  asyncHandler(async (req, res) => {
    const id = parsePortId(req.params.id);
    const { maxPowerKw } = parseBody(portPowerSchema, req.body);
    await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT id FROM ports WHERE id = $1 FOR UPDATE', [id]);
      if (!rows[0]) throw portNotFound();
      const { rows: open } = await client.query(
        'SELECT 1 FROM charging_sessions WHERE port_id = $1 AND ended_at IS NULL LIMIT 1',
        [id],
      );
      if (open[0]) throw new AppError(409, 'PORT_UNAVAILABLE', 'Cổng đang có phiên, chưa đổi được công suất');
      await client.query('UPDATE ports SET max_power_kw = $1 WHERE id = $2', [maxPowerKw, id]);
    });
    await logAudit(req.user.id, 'port.max_power', { portId: id, maxPowerKw });
    ok(res, toPort(await loadPort(id)));
  }),
);

// PATCH /ports/:id/service (owner của trạm/admin) — bật/tắt bảo trì cổng. Trả về các booking sắp tới
// trên cổng để owner huỷ (hoàn cọc) hoặc đổi cổng lúc check-in — hệ thống không tự huỷ thay owner.
router.patch(
  '/ports/:id/service',
  authMiddleware,
  rbacMiddleware('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
    const port = await findPortWithStation(id);
    if (!port) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
    assertOwnerOrAdmin(req.user, port.station_owner_id);

    const { serviceStatus, reason } = parseBody(portServiceSchema, req.body);
    await query('UPDATE ports SET service_status = $1 WHERE id = $2', [serviceStatus, id]);

    const { rows: bookingRows } = await query(
      `${BOOKING_SELECT}
       WHERE b.port_id = $1 AND b.status IN ('pending', 'confirmed') AND b.end_time > now()
       ORDER BY b.start_time`,
      [id],
    );
    await logAudit(req.user.id, 'port.service', { portId: id, serviceStatus, reason: reason ?? null });
    ok(res, {
      port: toPort(await loadPort(id)),
      affectedBookings: serviceStatus === 'maintenance' ? bookingRows.map((row) => toBooking(row)) : [],
    });
  }),
);

module.exports = router;
