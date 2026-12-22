const crypto = require('crypto');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const pool = require('../src/db');
const { signAccessToken, signRefreshToken } = require('../src/services/token');
const { toUser } = require('../src/services/users');

// DELETE theo thứ tự khoá ngoại thay cho TRUNCATE ... CASCADE: TRUNCATE phải tạo lại file cho
// mọi bảng + index (nhiều bảng/index sau migration business-flows) -> chậm, hay timeout trên Docker Desktop.
const resetDb = () =>
  pool.query(`
    DELETE FROM device_commands; DELETE FROM wallet_transactions;
    DELETE FROM payments; DELETE FROM incidents; DELETE FROM telemetry; DELETE FROM charging_sessions;
    DELETE FROM bookings; DELETE FROM ports; DELETE FROM stations; DELETE FROM audit_logs; DELETE FROM users;
    DELETE FROM price_tiers;
    INSERT INTO price_tiers (min_power_kw, price_per_kwh) VALUES (0, 3900), (22, 4200), (60, 4800), (120, 5400);
    ALTER SEQUENCE users_id_seq RESTART; ALTER SEQUENCE stations_id_seq RESTART; ALTER SEQUENCE ports_id_seq RESTART;
    ALTER SEQUENCE bookings_id_seq RESTART; ALTER SEQUENCE charging_sessions_id_seq RESTART;
    ALTER SEQUENCE payments_id_seq RESTART; ALTER SEQUENCE incidents_id_seq RESTART;
    ALTER SEQUENCE wallet_transactions_id_seq RESTART;
  `);

// Chèn user thẳng vào DB rồi ký token qua services/token.js — không gọi /auth/login
// (rate limit 10 lần/15 phút/IP sẽ làm test chập chờn khi tạo nhiều user).
const createUser = async ({
  name = 'Người dùng',
  email = 'user@example.com',
  password = 'matkhau123',
  role = 'driver',
  isActive = true,
} = {}) => {
  const hash = await bcrypt.hash(password, 4);
  const { rows } = await pool.query(
    'INSERT INTO users (name, email, password_hash, role, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [name, email, hash, role, isActive],
  );
  const row = rows[0];
  return {
    user: toUser(row),
    accessToken: signAccessToken(row.id, row.role),
    refreshToken: signRefreshToken(row.id, row.role),
  };
};

// Tài xế đi qua API /auth/register thật (để test luôn đường đăng ký); role khác không tự đăng ký
// được nữa (2026-11-18) nên tạo thẳng DB.
const registerUser = async ({ role = 'driver', ...overrides } = {}) => {
  const body = { name: 'Tài xế A', email: 'a@example.com', password: 'matkhau123', ...overrides };
  if (role !== 'driver') return createUser({ ...body, role });
  const res = await request(app).post('/auth/register').send(body);
  const cookies = readSetCookies(res);
  return { user: res.body.data.user, accessToken: cookies.sd_access, refreshToken: cookies.sd_refresh };
};

// Token chỉ trả qua Set-Cookie -> { tên: giá trị }
const readSetCookies = (res) =>
  Object.fromEntries(
    (res.headers['set-cookie'] ?? []).map((line) => {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))];
    }),
  );

const createAdmin = () =>
  createUser({ name: 'Admin', email: 'admin@example.com', password: 'adminpass123', role: 'admin' });

const createOwner = (overrides = {}) =>
  createUser({ name: 'Quản lý trạm', email: 'owner@example.com', role: 'owner', ...overrides });

// Tạo trực tiếp 1 trạm + cổng bằng SQL (quyền tạo trạm đã test riêng ở stations.test.js).
// Mặc định trạm có quản lý (tạo mới nếu không truyền ownerId) và cổng đang online — đủ điều
// kiện nhận đặt chỗ. Truyền ownerId: null để có trạm chưa phân công. powers[n - 1] là công suất
// cổng thứ n (thiếu thì 22 kW); mảng dài hơn portsCount thì tạo thêm cổng cho đủ.
const createStationWithPort = async ({ code = 'ST01', portsCount = 1, ownerId, online = true, powers = [] } = {}) => {
  let owner = null;
  let resolvedOwnerId = ownerId;
  if (ownerId === undefined) {
    owner = await createOwner({ email: `owner-${code.toLowerCase()}@example.com` });
    resolvedOwnerId = owner.user.id;
  }
  const { rows } = await pool.query(
    `INSERT INTO stations (name, code, geom, owner_id)
     VALUES ('Trạm test', $1, ST_SetSRID(ST_MakePoint(105.7829, 21.0368), 4326), $2)
     RETURNING id`,
    [code, resolvedOwnerId],
  );
  const stationId = rows[0].id;
  const portIds = [];
  const count = Math.max(portsCount, powers.length);
  for (let n = 1; n <= count; n += 1) {
    const { rows: portRows } = await pool.query(
      `INSERT INTO ports (station_id, port_number, last_seen_at, max_power_kw)
       VALUES ($1, $2, ${online ? 'now()' : 'NULL'}, $3)
       RETURNING id`,
      [stationId, n, powers[n - 1] ?? 22],
    );
    portIds.push(portRows[0].id);
  }
  return { stationId, portId: portIds[0], portIds, owner };
};

// Mốc giờ Việt Nam cụ thể (vd vnTime(1, 10) = 10h sáng mai giờ VN) — để test không phụ thuộc giờ chạy
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const vnTime = (daysAhead, hour, minute = 0) => {
  const nowVn = new Date(Date.now() + VN_OFFSET_MS);
  return new Date(
    Date.UTC(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate() + daysAhead, hour, minute) - VN_OFFSET_MS,
  );
};
const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60 * 1000);

// Ký giống đúng thuật toán của services/vnpay.js để giả lập callback VNPay
const signVnpay = (params) => {
  const sorted = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .reduce((acc, k) => {
      acc[k] = params[k];
      return acc;
    }, {});
  const signData = Object.entries(sorted)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%20/g, '+')}`)
    .join('&');
  return crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(signData, 'utf-8').digest('hex');
};
const withValidSignature = (params) => ({ ...params, vnp_SecureHash: signVnpay(params) });

const simulateIpn = (txnRef, { amount, responseCode = '00', transactionNo = '14231456' } = {}) =>
  request(app)
    .get('/payments/vnpay-ipn')
    .query(
      withValidSignature({
        vnp_TxnRef: txnRef,
        vnp_Amount: String(Math.round(amount * 100)),
        vnp_ResponseCode: responseCode,
        vnp_TransactionStatus: responseCode,
        vnp_TransactionNo: transactionNo,
      }),
    );

const latestPayment = async ({ bookingId, sessionId }) => {
  const { rows } = bookingId
    ? await pool.query(
        "SELECT * FROM payments WHERE booking_id = $1 AND purpose = 'booking_deposit' ORDER BY id DESC LIMIT 1",
        [bookingId],
      )
    : await pool.query(
        "SELECT * FROM payments WHERE charging_session_id = $1 AND purpose = 'session' ORDER BY id DESC LIMIT 1",
        [sessionId],
      );
  return rows[0];
};

// IPN thành công cho giao dịch cọc mới nhất của booking
const payDeposit = async (bookingId) => {
  const payment = await latestPayment({ bookingId });
  return simulateIpn(payment.vnpay_txn_ref, { amount: Number(payment.amount) });
};

// Chèn booking thẳng DB (bỏ qua luật đặt chỗ) — dùng khi cần booking ở thời điểm/trạng thái cụ thể.
// depositPaid: kèm giao dịch cọc 20.000đ đã thành công.
const insertBooking = async ({
  userId,
  portId,
  startOffsetMin = 0,
  durationMin = 60,
  status = 'confirmed',
  code = '123456',
  depositPaid = true,
}) => {
  const { rows } = await pool.query(
    `INSERT INTO bookings (user_id, port_id, start_time, end_time, status, deposit_amount, check_in_code)
     VALUES ($1, $2, now() + make_interval(mins => $3), now() + make_interval(mins => $3 + $4), $5, 20000, $6)
     RETURNING *`,
    [userId, portId, startOffsetMin, durationMin, status, code],
  );
  const booking = rows[0];
  if (depositPaid) {
    await pool.query(
      `INSERT INTO payments (purpose, booking_id, user_id, amount, status, vnpay_txn_ref, paid_at)
       VALUES ('booking_deposit', $1, $2, 20000, 'success', $3, now())`,
      [booking.id, userId, `DEP${booking.id}`],
    );
  }
  return booking;
};

// Chèn phiên luồng 2 chiều thẳng DB (bỏ qua POST /sessions) — dùng khi cần phiên ở state cụ thể.
const insertSession = async ({
  portId,
  userId,
  state = 'starting',
  startedAt = new Date(),
  energyKwh = 0,
  unitPrice = 4200,
  amountLimit = 100000,
  maxEnergyKwh = 23.809,
  finishedAt = null,
  endReason = null,
  energyCost = null,
  stopRequestedAt = null,
}) => {
  const { rows } = await pool.query(
    `INSERT INTO charging_sessions
       (port_id, user_id, state, started_at, energy_kwh, energy_start_kwh, unit_price, amount_limit, max_energy_kwh,
        finished_at, end_reason, energy_cost, stop_requested_at)
     VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [portId, userId, state, startedAt, energyKwh, unitPrice, amountLimit, maxEnergyKwh, finishedAt, endReason, energyCost,
      stopRequestedAt],
  );
  return rows[0];
};

module.exports = {
  resetDb,
  createUser,
  registerUser,
  readSetCookies,
  createAdmin,
  createOwner,
  createStationWithPort,
  vnTime,
  minutesFromNow,
  signVnpay,
  withValidSignature,
  simulateIpn,
  latestPayment,
  payDeposit,
  insertBooking,
  insertSession,
};
