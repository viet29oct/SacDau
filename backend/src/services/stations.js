const { query } = require('../db');
const { AppError } = require('../utils/http');
const { OFFLINE_AFTER_SECONDS } = require('../config/rules');
const { PORT_PRICES_SQL, currentPrice } = require('./pricing');

// online = có bản tin MQTT trong OFFLINE_AFTER_SECONDS gần nhất (giờ server); chưa từng gửi -> false
const isPortOnline = (lastSeenAt, now = Date.now()) =>
  Boolean(lastSeenAt) && now - new Date(lastSeenAt).getTime() <= OFFLINE_AFTER_SECONDS * 1000;

// Cổng kèm mã trạm (để ghép mã cổng ST01-1), 3 giá theo bậc công suất hiện tại và giờ hết hạn của
// lượt giữ đang có hiệu lực
const PORT_SELECT = `
  SELECT p.*, s.code AS station_code, ${PORT_PRICES_SQL} AS prices,
         (SELECT b.end_time FROM bookings b
          WHERE b.port_id = p.id AND b.status = 'confirmed' AND b.end_time > now() LIMIT 1) AS reserved_until
  FROM ports p JOIN stations s ON s.id = p.station_id`;

// Object Station/Port chuẩn theo docs/contracts.md mục 3
const toPort = (row) => ({
  id: row.id,
  stationId: row.station_id,
  portNumber: row.port_number,
  code: row.station_code ? `${row.station_code}-${row.port_number}` : null,
  maxPowerKw: Number(row.max_power_kw),
  prices: row.prices ?? null,
  ...(row.prices ? currentPrice(row.prices) : { pricePerKwh: null, nextPrice: null }),
  status: row.status,
  serviceStatus: row.service_status,
  online: isPortOnline(row.last_seen_at),
  lastSeenAt: row.last_seen_at,
  reservedUntil: row.reserved_until ?? null,
});

// managed: route quản lý trạm mới trả % chia cho đối tác, API công khai thì không
const toStation = (row, ports = [], { managed = false } = {}) => ({
  id: row.id,
  name: row.name,
  ownerId: row.owner_id,
  isActive: row.is_active,
  location: { lat: Number(row.lat), lng: Number(row.lng) },
  ports: ports.map(toPort),
  ...(managed && { partnerSharePercent: row.partner_share_percent }),
  createdAt: row.created_at,
});

// geom -> {lat,lng} qua ST_X/ST_Y (PostGIS), không tính toán tọa độ bằng JS
const STATION_COLUMNS =
  'id, owner_id, name, code, is_active, partner_share_percent, ST_X(geom) AS lng, ST_Y(geom) AS lat, created_at';

const findStationRowById = async (id) => {
  const { rows } = await query(`SELECT ${STATION_COLUMNS} FROM stations WHERE id = $1`, [id]);
  return rows[0];
};

const findPortsByStationIds = async (stationIds) => {
  if (stationIds.length === 0) return new Map();
  const { rows } = await query(`${PORT_SELECT} WHERE p.station_id = ANY($1::int[]) ORDER BY p.port_number`, [
    stationIds,
  ]);
  const map = new Map();
  for (const row of rows) {
    const list = map.get(row.station_id) ?? [];
    list.push(row);
    map.set(row.station_id, list);
  }
  return map;
};

// Trả về các Station đầy đủ (kèm ports) cho 1 danh sách row trạm
const withPorts = async (stationRows, options) => {
  const portsByStation = await findPortsByStationIds(stationRows.map((row) => row.id));
  return stationRows.map((row) => toStation(row, portsByStation.get(row.id) ?? [], options));
};

// Port kèm thông tin trạm (owner, active) — dùng cho kiểm tra quyền owner theo cổng
const findPortWithStation = async (portId, client = { query }) => {
  const { rows } = await client.query(
    `SELECT p.*, s.owner_id AS station_owner_id, s.is_active AS station_is_active, s.code AS station_code
     FROM ports p JOIN stations s ON s.id = p.station_id
     WHERE p.id = $1`,
    [portId],
  );
  return rows[0];
};

const stationNotFoundError = () => new AppError(404, 'STATION_NOT_FOUND', 'Không tìm thấy trạm');

module.exports = {
  isPortOnline,
  toStation,
  toPort,
  PORT_SELECT,
  STATION_COLUMNS,
  findStationRowById,
  findPortsByStationIds,
  findPortWithStation,
  withPorts,
  stationNotFoundError,
};
