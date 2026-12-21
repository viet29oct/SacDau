// Công suất cổng là dữ liệu giả lập để demo bậc giá, không phải số liệu thật của trạm
// Nạp 46 trạm sạc OSM Bắc Ninh (gis/data/stations_osm.geojson) vào DB làm mạng trạm giả lập,
// cùng bộ trạm plugin GIS dùng, để plugin đọc thẳng từ PostGIS ra cùng kết quả (#22, #37).
// Mỗi trạm 2 cổng, gán cho một tài khoản owner. Chạy lại không tạo trùng: trạm đã có code thì bỏ qua.
// Cũng dời ST01 (trạm có mạch thật) về cổng chính ĐH Điện lực, chỉ đổi toạ độ, giữ cổng và lịch sử.
//
// Dùng: npm run seed:bac-ninh -- quanly.bacninh@sacdau.vn matkhau123
// Email đã có thì phải là tài khoản owner, mật khẩu giữ nguyên.
require('dotenv/config');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { parseEmail, parsePassword } = require('../services/users');

const GEOJSON = path.resolve(__dirname, '../../../gis/data/stations_osm.geojson');
const OWNER_NAME = 'Quản lý Bắc Ninh';
const PORTS_PER_STATION = 2;
// Gán lần lượt theo thứ tự tạo cổng để bản đồ có đủ các bậc giá 0/22/60/120 kW
const PORT_POWERS_KW = [22, 60, 120, 7.4];
// node "Cổng chính" của Trường ĐH Điện lực trên OSM (way 829264861), 235 Hoàng Quốc Việt
const ST01_GATE = { lat: 21.046362, lng: 105.785214 };

const readStations = () => {
  const { features } = JSON.parse(fs.readFileSync(GEOJSON, 'utf8'));
  return features.map(({ properties, geometry }) => {
    const [lng, lat] = geometry.coordinates;
    // tên trong OSM chỉ có "VinFast"/"Trạm sạc VinFast"/null, thêm code để phân biệt trên bản đồ
    const name = `Trạm sạc ${properties.operator ? `${properties.operator} ` : ''}${properties.code}`;
    return { code: properties.code, name, lat, lng };
  });
};

const ensureOwner = async (client, email, password) => {
  const passwordHash = await bcrypt.hash(password, 10);
  await client.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'owner')
     ON CONFLICT (email) DO NOTHING`,
    [OWNER_NAME, email, passwordHash],
  );
  const { rows } = await client.query('SELECT id, role FROM users WHERE email = $1', [email]);
  if (rows[0].role !== 'owner') throw new Error(`${email} đã có nhưng role là ${rows[0].role}, không phải owner`);
  return rows[0].id;
};

const main = async () => {
  const [rawEmail, rawPassword] = process.argv.slice(2);
  const email = parseEmail(rawEmail);
  const password = parsePassword(rawPassword);
  const stations = readStations();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ownerId = await ensureOwner(client, email, password);

    let created = 0;
    let portsCreated = 0;
    for (const station of stations) {
      const { rows } = await client.query(
        `INSERT INTO stations (name, code, owner_id, geom)
         VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326))
         ON CONFLICT (code) DO NOTHING
         RETURNING id`,
        [station.name, station.code, ownerId, station.lng, station.lat],
      );
      if (!rows[0]) continue;
      for (let portNumber = 1; portNumber <= PORTS_PER_STATION; portNumber += 1) {
        const power = PORT_POWERS_KW[portsCreated % PORT_POWERS_KW.length];
        await client.query('INSERT INTO ports (station_id, port_number, max_power_kw) VALUES ($1, $2, $3)', [
          rows[0].id,
          portNumber,
          power,
        ]);
        portsCreated += 1;
      }
      created += 1;
    }
    const moved = await client.query(
      `UPDATE stations SET geom = ST_SetSRID(ST_MakePoint($1, $2), 4326) WHERE code = 'ST01'`,
      [ST01_GATE.lng, ST01_GATE.lat],
    );
    await client.query('COMMIT');
    console.log(`Owner id=${ownerId} (${email}). Trạm mới: ${created}, đã có sẵn: ${stations.length - created}`);
    console.log(moved.rowCount ? 'ST01 đặt ở cổng ĐH Điện lực' : 'Chưa có ST01, bỏ qua bước dời trạm');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

main()
  .catch((err) => {
    console.error('seed:bac-ninh lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
