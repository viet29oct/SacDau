const { Router } = require('express');
const { query } = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware, assertOwnerOrAdmin } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { MAX_ID, parseId } = require('../utils/ids');
const notify = require('../services/notify');
const { parseBody } = require('../validation/validate');
const { portServiceSchema, portPowerSchema } = require('../validation/schemas');
const { logAudit } = require('../services/audit');
const { assertNoLoss } = require('../services/pricing');
const { announceHoldClosed, closeHold, findActiveHold, lockPort } = require('../services/bookings');
const { PORT_SELECT, findPortWithStation, findStationRowById, toPort } = require('../services/stations');

const router = Router();

const portNotFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
const parsePortId = (raw) => {
  const id = parseId(raw);
  if (!id) throw portNotFound();
  return id;
};
const loadPort = async (id) => (await query(`${PORT_SELECT} WHERE p.id = $1`, [id])).rows[0];

// GET /ports/by-code/:code — công khai, trang quét QR ở cổng (vd ST01-1). Mã phân biệt hoa/thường,
// frontend tự đổi sang chữ hoa. Trạm ngừng hoạt động coi như không có cổng.
router.get(
  '/ports/by-code/:code',
  asyncHandler(async (req, res) => {
    const match = /^([A-Za-z0-9_]+)-(\d+)$/.exec(String(req.params.code));
    if (!match || Number(match[2]) > MAX_ID) throw portNotFound();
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

// PATCH /ports/:id { maxPowerKw } (chỉ admin) — công suất quyết định bậc giá; cổng đang có phiên
// hoặc có người giữ thì chưa cho đổi, để giá và giới hạn kWh khớp với lúc họ bấm.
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
      if (await findActiveHold(client, id)) {
        throw new AppError(409, 'PORT_UNAVAILABLE', 'Cổng đang có người giữ, chưa đổi được công suất');
      }
      await client.query('UPDATE ports SET max_power_kw = $1 WHERE id = $2', [maxPowerKw, id]);
      await assertNoLoss(client);
    });
    await logAudit(req.user.id, 'port.max_power', { portId: id, maxPowerKw });
    ok(res, toPort(await loadPort(id)));
  }),
);

// PATCH /ports/:id/service (owner của trạm/admin) — bật/tắt bảo trì cổng. Bật bảo trì không cắt
// phiên đang chạy nhưng huỷ lượt giữ trên cổng, vì người giữ tới nơi cũng không sạc được.
router.patch(
  '/ports/:id/service',
  authMiddleware,
  rbacMiddleware('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePortId(req.params.id);
    const port = await findPortWithStation(id);
    if (!port) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy cổng sạc');
    assertOwnerOrAdmin(req.user, port.station_owner_id);

    const { serviceStatus, reason } = parseBody(portServiceSchema, req.body);
    const now = new Date();
    const closed = await withTransaction(async (client) => {
      const locked = await lockPort(client, id);
      await client.query('UPDATE ports SET service_status = $1 WHERE id = $2', [serviceStatus, id]);
      const hold = serviceStatus === 'maintenance' ? await findActiveHold(client, id, now) : null;
      return hold
        ? closeHold(client, { hold, port: locked, status: 'cancelled', reason: 'Cổng chuyển sang bảo trì', closedBy: req.user.id }, now)
        : null;
    });
    if (closed) announceHoldClosed(closed);

    await logAudit(req.user.id, 'port.service', {
      portId: id,
      serviceStatus,
      reason: reason ?? null,
      cancelledBookingId: closed?.hold.id ?? null,
    });
    const updated = toPort(await loadPort(id));
    notify.portUpdated({
      stationCode: port.station_code,
      portId: id,
      status: updated.status,
      serviceStatus,
      powerKw: null,
      online: updated.online,
      recordedAt: updated.lastSeenAt,
    });
    ok(res, { port: updated });
  }),
);

module.exports = router;
