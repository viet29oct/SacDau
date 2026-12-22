// Xoá dữ liệu giao dịch của trạm ST01 trong DB dev để buổi demo bắt đầu từ màn hình trống:
// đặt chỗ, phiên sạc, lệnh xuống mạch, thanh toán, telemetry, sự cố; sổ ví và số dư của tài khoản demo
// (e2e-demo). Giữ tài khoản, trạm, cổng và bảng giá.
// Không khôi phục được. Chỉ chạy trên DB dev, không chạy khi DATABASE_URL trỏ chỗ khác localhost.
//
// Dùng: ALLOW_DEV_SCRIPTS=1 npm run demo:reset
require('dotenv/config');

if (process.env.ALLOW_DEV_SCRIPTS !== '1') {
  console.error('Script dev chỉ chạy khi ALLOW_DEV_SCRIPTS=1 (xem backend/.env.example)');
  process.exit(1);
}

const pool = require('../db');

const STATION = 'ST01';
const DEMO_EMAIL = 'e2e-driver@sacdau.test';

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
    // Sổ ví chỉ thêm khi chạy thật; riêng dữ liệu demo được xoá để buổi demo bắt đầu từ ví 0đ.
    // Phải xoá trước payments/phiên vì sổ trỏ tới chúng.
    count.walletDemo = (
      await client.query(
        `DELETE FROM wallet_transactions WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
        [DEMO_EMAIL],
      )
    ).rowCount;
    await client.query('UPDATE users SET wallet_balance = 0 WHERE email = $1', [DEMO_EMAIL]);
    const { rows: ledger } = await client.query(
      `SELECT count(*)::int AS n FROM wallet_transactions
       WHERE session_id IN (SELECT id FROM charging_sessions WHERE port_id IN ${ports})
          OR payment_id IN (SELECT id FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE port_id IN ${ports})
                              OR charging_session_id IN (SELECT id FROM charging_sessions WHERE port_id IN ${ports}))`,
      [stationId],
    );
    // Tài xế khác đã bị trừ tiền ở ST01: không xoá sổ của họ, dừng để không vỡ khoá ngoại
    if (ledger[0].n > 0) {
      throw new Error(`${ledger[0].n} dòng sổ ví của tài khoản khác còn trỏ tới ${STATION}, chưa dọn được (khôi phục bằng dump)`);
    }
    // Lệnh xuống mạch trỏ tới phiên sắp xoá -> xoá trước
    count.deviceCommands = (await client.query(`DELETE FROM device_commands WHERE port_id IN ${ports}`, [stationId]))
      .rowCount;
    count.payments = (
      await client.query(
        `DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE port_id IN ${ports})
           OR charging_session_id IN (SELECT id FROM charging_sessions WHERE port_id IN ${ports})
           OR (purpose = 'wallet_topup' AND user_id = (SELECT id FROM users WHERE email = $2))`,
        [stationId, DEMO_EMAIL],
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
