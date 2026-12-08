// Xoá dữ liệu giao dịch của trạm ST01 trong DB dev để buổi demo bắt đầu từ màn hình trống:
// đặt chỗ, phiên sạc, thanh toán, telemetry, sự cố. Giữ tài khoản, trạm và cổng.
// Không khôi phục được. Chỉ chạy trên DB dev, không chạy khi DATABASE_URL trỏ chỗ khác localhost.
//
// Dùng: npm run demo:reset
require('dotenv/config');
const pool = require('../db');

const STATION = 'ST01';

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error('DATABASE_URL không trỏ localhost, dừng để không xoá nhầm DB thật');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id FROM stations WHERE code = $1', [STATION]);
    if (!rows[0]) throw new Error(`Không có trạm ${STATION} trong DB`);
    const stationId = rows[0].id;
    const ports = '(SELECT id FROM ports WHERE station_id = $1)';

    const count = {};
    count.payments = (
      await client.query(
        `DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE port_id IN ${ports})
           OR charging_session_id IN (SELECT id FROM charging_sessions WHERE port_id IN ${ports})`,
        [stationId],
      )
    ).rowCount;
    count.incidents = (await client.query(`DELETE FROM incidents WHERE port_id IN ${ports}`, [stationId])).rowCount;
    count.telemetry = (await client.query('DELETE FROM telemetry WHERE station_id = $1', [stationId])).rowCount;
    count.sessions = (await client.query(`DELETE FROM charging_sessions WHERE port_id IN ${ports}`, [stationId])).rowCount;
    count.bookings = (await client.query(`DELETE FROM bookings WHERE port_id IN ${ports}`, [stationId])).rowCount;
    await client.query(
      `UPDATE ports SET status = 'idle', service_status = 'in_service', last_seen_at = NULL WHERE station_id = $1`,
      [stationId],
    );
    await client.query('COMMIT');
    console.log(`Đã dọn trạm ${STATION}:`, count);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

main()
  .catch((err) => {
    console.error('demo:reset lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
