const { Router } = require('express');
const pool = require('../db');
const { query } = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { validateBody, parseBody } = require('../validation/validate');
const { createStationSchema, updateStationSchema, assignOwnerSchema } = require('../validation/schemas');
const { logAudit } = require('../services/audit');
const rules = require('../config/rules');
const { parseId } = require('../utils/ids');
const { assertNoLoss } = require('../services/pricing');
const {
  STATION_COLUMNS,
  findStationRowById,
  withPorts,
  stationNotFoundError,
} = require('../services/stations');

const router = Router();

const parseStationId = (raw) => {
  const id = parseId(raw);
  if (!id) throw stationNotFoundError();
  return id;
};

const RETURNING_STATION = `RETURNING ${STATION_COLUMNS}`;

// Mô hình: admin tạo/sửa/ngừng hoạt động trạm + phân công owner; owner chỉ thao tác vận hành
// (bảo trì cổng, dừng phiên) trên trạm được phân công. Xem docs/LUONG_NGHIEP_VU.md mục 3.

// GET /stations?near=lat,lng&radiusKm= — public, chỉ trạm đang hoạt động
router.get(
  '/stations',
  asyncHandler(async (req, res) => {
    const { near, radiusKm } = req.query;
    let rows;

    if ([near, radiusKm].some((value) => value !== undefined && typeof value !== 'string')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'near phải có dạng lat,lng, radiusKm là số');
    }
    const radius = radiusKm === undefined ? 5 : Number(radiusKm);
    if (!(radius > 0 && radius <= 20000)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'radiusKm phải là số lớn hơn 0 và không quá 20000');
    }

    if (near) {
      const [latStr, lngStr] = near.split(',');
      const lat = Number(latStr);
      const lng = Number(lngStr);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'near phải có dạng lat,lng');
      }
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Toạ độ near ngoài phạm vi');
      }
      const radiusMeters = radius * 1000;
      ({ rows } = await query(
        `SELECT ${STATION_COLUMNS}
         FROM stations
         WHERE is_active
           AND ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
         ORDER BY geom::geography <-> ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography`,
        [lng, lat, radiusMeters],
      ));
    } else {
      ({ rows } = await query(`SELECT ${STATION_COLUMNS} FROM stations WHERE is_active ORDER BY id`));
    }

    ok(res, await withPorts(rows));
  }),
);

// GET /stations/managed — owner: trạm được phân công; admin: tất cả (kể cả đã ngừng hoạt động).
// Khai báo TRƯỚC /stations/:id, nếu không "managed" sẽ bị khớp vào :id.
router.get(
  '/stations/managed',
  authMiddleware,
  rbacMiddleware('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const { rows } =
      req.user.role === 'admin'
        ? await query(`SELECT ${STATION_COLUMNS} FROM stations ORDER BY id`)
        : await query(`SELECT ${STATION_COLUMNS} FROM stations WHERE owner_id = $1 AND is_active ORDER BY id`, [
            req.user.id,
          ]);
    ok(res, await withPorts(rows, { managed: true }));
  }),
);

// GET /stations/:id — public; trạm đã ngừng hoạt động coi như không tồn tại (admin xem qua /managed)
router.get(
  '/stations/:id',
  asyncHandler(async (req, res) => {
    const id = parseStationId(req.params.id);
    const row = await findStationRowById(id);
    if (!row || !row.is_active) throw stationNotFoundError();
    const [station] = await withPorts([row]);
    ok(res, station);
  }),
);

// POST /stations (chỉ admin) — body { name, code, lat, lng, ports?: [{ maxPowerKw }], portsCount?, partnerSharePercent? }.
// Có ports thì cổng thứ n lấy công suất ports[n-1]; không có thì tạo portsCount cổng 22 kW, đánh số 1..N.
router.post(
  '/stations',
  authMiddleware,
  rbacMiddleware('admin'),
  validateBody(createStationSchema),
  asyncHandler(async (req, res) => {
    const { name, code, lat, lng, portsCount = 1, ports, partnerSharePercent } = req.body;
    const powers = ports ? ports.map((p) => p.maxPowerKw) : Array(portsCount).fill(rules.DEFAULT_PORT_POWER_KW);
    const client = await pool.connect();
    let station;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO stations (name, code, geom, partner_share_percent)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5)
         ${RETURNING_STATION}`,
        [name, code, lng, lat, partnerSharePercent ?? rules.DEFAULT_PARTNER_SHARE_PERCENT],
      );
      station = rows[0];
      for (let portNumber = 1; portNumber <= powers.length; portNumber += 1) {
        await client.query('INSERT INTO ports (station_id, port_number, max_power_kw) VALUES ($1, $2, $3)', [
          station.id,
          portNumber,
          powers[portNumber - 1],
        ]);
      }
      await assertNoLoss(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      if (err?.code === '23505') {
        throw new AppError(409, 'STATION_CODE_ALREADY_EXISTS', 'code trạm đã tồn tại');
      }
      throw err;
    } finally {
      client.release();
    }
    await logAudit(req.user.id, 'station.create', {
      stationId: station.id,
      code,
      portsCount: powers.length,
      powers,
      partnerSharePercent: station.partner_share_percent,
    });
    const [result] = await withPorts([station], { managed: true });
    ok(res, result, 201);
  }),
);

// PATCH /stations/:id (chỉ admin) — dữ liệu gốc (tên, toạ độ) không để owner sửa, tránh làm sai dữ liệu GIS
router.patch(
  '/stations/:id',
  authMiddleware,
  rbacMiddleware('admin'),
  asyncHandler(async (req, res) => {
    const id = parseStationId(req.params.id);
    const existing = await findStationRowById(id);
    if (!existing) throw stationNotFoundError();

    const { name, lat, lng, partnerSharePercent } = parseBody(updateStationSchema, req.body);
    const rows = await withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE stations
         SET name = COALESCE($1, name), geom = ST_SetSRID(ST_MakePoint($2, $3), 4326),
             partner_share_percent = COALESCE($5, partner_share_percent)
         WHERE id = $4
         ${RETURNING_STATION}`,
        [name ?? null, lng ?? existing.lng, lat ?? existing.lat, id, partnerSharePercent ?? null],
      );
      if (partnerSharePercent !== undefined) await assertNoLoss(client);
      return updated.rows;
    });
    await logAudit(req.user.id, 'station.update', { stationId: id, name, lat, lng, partnerSharePercent });
    const [station] = await withPorts(rows, { managed: true });
    ok(res, station);
  }),
);

// DELETE /stations/:id (chỉ admin) — NGỪNG HOẠT ĐỘNG (soft), không xoá cứng: trạm có lịch sử
// lượt giữ/phiên/giao dịch ví, xoá cứng vừa lỗi khoá ngoại vừa mất dữ liệu tài chính.
router.delete(
  '/stations/:id',
  authMiddleware,
  rbacMiddleware('admin'),
  asyncHandler(async (req, res) => {
    const id = parseStationId(req.params.id);
    const existing = await findStationRowById(id);
    if (!existing) throw stationNotFoundError();

    const rows = await withTransaction(async (client) => {
      // Khoá mọi cổng trước khi kiểm: bắt đầu sạc và giữ trụ cũng khoá cổng nên không chen vào giữa được
      await client.query('SELECT id FROM ports WHERE station_id = $1 ORDER BY id FOR UPDATE', [id]);
      const { rows: inUse } = await client.query(
        `SELECT 1 FROM ports p
         WHERE p.station_id = $1 AND (
           EXISTS (SELECT 1 FROM charging_sessions cs WHERE cs.port_id = p.id AND cs.ended_at IS NULL)
           OR EXISTS (
             SELECT 1 FROM bookings b
             WHERE b.port_id = p.id AND b.status = 'confirmed' AND b.end_time > now()
           )
         )
         LIMIT 1`,
        [id],
      );
      if (inUse[0]) {
        throw new AppError(
          409,
          'STATION_IN_USE',
          'Trạm còn phiên đang sạc hoặc lượt giữ trụ, hãy xử lý trước khi ngừng hoạt động',
        );
      }
      const updated = await client.query(`UPDATE stations SET is_active = false WHERE id = $1 ${RETURNING_STATION}`, [id]);
      return updated.rows;
    });
    await logAudit(req.user.id, 'station.deactivate', { stationId: id });
    const [station] = await withPorts(rows, { managed: true });
    ok(res, station);
  }),
);

// PATCH /stations/:id/assign-owner (chỉ admin) — body { ownerId }: tài khoản owner đang hoạt động
router.patch(
  '/stations/:id/assign-owner',
  authMiddleware,
  rbacMiddleware('admin'),
  validateBody(assignOwnerSchema),
  asyncHandler(async (req, res) => {
    const id = parseStationId(req.params.id);
    const { ownerId } = req.body;

    const { rows: ownerRows } = await query('SELECT id, role, is_active FROM users WHERE id = $1', [ownerId]);
    const ownerUser = ownerRows[0];
    if (!ownerUser) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản ownerId');
    if (ownerUser.role !== 'owner') {
      throw new AppError(400, 'VALIDATION_ERROR', 'ownerId phải là tài khoản có role owner');
    }
    if (!ownerUser.is_active) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Tài khoản quản lý này đang bị khoá');
    }

    const { rows } = await query(`UPDATE stations SET owner_id = $1 WHERE id = $2 ${RETURNING_STATION}`, [
      ownerId,
      id,
    ]);
    if (!rows[0]) throw stationNotFoundError();
    await logAudit(req.user.id, 'station.assign_owner', { stationId: id, ownerId });
    const [station] = await withPorts(rows, { managed: true });
    ok(res, station);
  }),
);

module.exports = router;
