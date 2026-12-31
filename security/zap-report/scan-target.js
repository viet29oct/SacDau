// Backend tạm để OWASP ZAP quét: chạy code thật của backend/ nhưng trên DB riêng với dữ liệu giả,
// không nối MQTT, VNPay, Gemini, Turnstile. Cách chạy: README.md cùng thư mục.
//   node security/zap-report/scan-target.js <thư mục ghi token và openapi.json>
//   node security/zap-report/scan-target.js --drop
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createRequire } = require('module');

const backendDir = path.join(__dirname, '..', '..', 'backend');
const load = createRequire(path.join(backendDir, 'package.json'));
const SCAN_DB = 'sacdau_scan';
const PORT = 3100;

if (process.env.NODE_ENV === 'production') throw new Error('Không chạy bài quét ở production');
// Tạo và xoá DB nên cần tài khoản quản trị, không dùng tài khoản ít quyền của backend
const rootEnv = load('dotenv').parse(fs.readFileSync(path.join(backendDir, '..', '.env')));
if (!rootEnv.MIGRATE_DATABASE_URL) throw new Error('Thiếu MIGRATE_DATABASE_URL trong .env ở thư mục gốc');
const devUrl = new URL(rootEnv.MIGRATE_DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(devUrl.hostname)) throw new Error('Chỉ quét với Postgres trên máy này');
const urlOf = (database) => {
  const url = new URL(devUrl);
  url.pathname = `/${database}`;
  return url.href;
};

// Đặt trước khi nạp code backend. Chuỗi rỗng để dotenv không lấy giá trị thật trong backend/.env
Object.assign(process.env, {
  PORT: String(PORT),
  DATABASE_URL: urlOf(SCAN_DB),
  JWT_SECRET: 'zap_access_secret',
  JWT_REFRESH_SECRET: 'zap_refresh_secret',
  JWT_ACCESS_EXPIRES_IN: '12h', // lần quét dài hơn 15 phút
  REGISTER_RATE_LIMIT: '1000000', // để ZAP thử hết payload ở /auth/register
  FRONTEND_URL: 'http://localhost:5173',
  MQTT_BROKER_URL: 'mqtt://127.0.0.1:1',
  MQTT_USERNAME: '',
  MQTT_PASSWORD: '',
  VNPAY_TMN_CODE: 'ZAPTEST',
  VNPAY_HASH_SECRET: 'zap_vnpay_secret',
  VNPAY_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  VNPAY_RETURN_URL: `http://localhost:${PORT}/payments/vnpay-return`,
  TURNSTILE_SECRET_KEY: '',
  GEMINI_API_KEY: '',
  TRUST_PROXY: '',
  LOG_LEVEL: 'error',
});

const { Pool } = load('pg');

const recreateDb = async (create) => {
  const admin = new Pool({ connectionString: urlOf('postgres') });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${SCAN_DB} WITH (FORCE)`);
    if (create) await admin.query(`CREATE DATABASE ${SCAN_DB}`);
  } finally {
    await admin.end();
  }
};

const seed = async (pool) => {
  const hash = await load('bcryptjs').hash('mat-khau-gia-zap', 4);
  const ids = {};
  for (const role of ['admin', 'owner', 'driver']) {
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password_hash, role, wallet_balance) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [`ZAP ${role}`, `${role}@zap.test`, hash, role, role === 'driver' ? 500000 : 0],
    );
    ids[role] = rows[0].id;
  }
  const { rows: st } = await pool.query(
    `INSERT INTO stations (name, code, geom, owner_id)
     VALUES ('Trạm ZAP', 'ZAP01', ST_SetSRID(ST_MakePoint(106.07, 21.18), 4326), $1) RETURNING id`,
    [ids.owner],
  );
  ids.station = st[0].id;
  const { rows: port } = await pool.query(
    'INSERT INTO ports (station_id, port_number, last_seen_at, max_power_kw) VALUES ($1, 1, now(), 22), ($1, 2, now(), 60) RETURNING id',
    [ids.station],
  );
  ids.port = port[0].id;
  const { rows: ses } = await pool.query(
    `INSERT INTO charging_sessions (port_id, user_id, partner_id, started_at, ended_at, state, energy_kwh, cost)
     VALUES ($1, $2, $3, now() - interval '2 hours', now() - interval '1 hour', 'closed', 5, 21000) RETURNING id`,
    [ids.port, ids.driver, ids.owner],
  );
  ids.session = ses[0].id;
  const { rows: inc } = await pool.query("INSERT INTO incidents (port_id, type) VALUES ($1, 'fault') RETURNING id", [ids.port]);
  ids.incident = inc[0].id;
  return ids;
};

// Mô tả đủ các route của backend để ZAP biết gọi gì (project chưa có Swagger)
const openapi = (ids) => {
  const e = (method, url, body, query) => ({ method, url, body, query });
  const list = [
    e('get', '/health'), e('get', '/config'), e('get', '/price-tiers'),
    e('put', '/price-tiers', { tiers: [{ minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } }] }),
    e('post', '/auth/register', { name: 'ZAP', email: 'moi@zap.test', password: 'matkhau123' }),
    e('post', '/auth/login', { email: 'driver@zap.test', password: 'sai-mat-khau' }),
    e('post', '/auth/refresh'), e('post', '/auth/logout'),
    e('get', '/users'), e('post', '/users', { name: 'ZAP', email: 'tao@zap.test', password: 'matkhau123', role: 'owner' }),
    e('get', '/users/me'), e('patch', '/users/me/password', { currentPassword: 'sai-mat-khau', newPassword: 'matkhau456' }),
    e('patch', `/users/{id:${ids.driver}}`, { name: 'ZAP driver' }),
    e('patch', `/users/{id:${ids.driver}}/status`, { isActive: true }),
    e('get', '/stations', null, { near: '21.18,106.07', radiusKm: '5' }), e('get', '/stations/managed'),
    e('get', `/stations/{id:${ids.station}}`),
    e('post', '/stations', { name: 'ZAP', code: 'ZAP02', lat: 21.1, lng: 106.1, ports: [{ maxPowerKw: 22 }], partnerSharePercent: 18 }),
    e('patch', `/stations/{id:${ids.station}}`, { name: 'Trạm ZAP' }),
    e('delete', '/stations/{id:999}'),
    e('patch', `/stations/{id:${ids.station}}/assign-owner`, { ownerId: ids.owner }),
    e('get', `/stations/{id:${ids.station}}/sessions`),
    e('get', '/ports/by-code/{code:ZAP01-1}'), e('patch', `/ports/{id:${ids.port}}`, { maxPowerKw: 22 }),
    e('patch', `/ports/{id:${ids.port}}/service`, { serviceStatus: 'in_service', reason: 'zap' }),
    e('post', '/bookings', { portId: ids.port }), e('get', '/bookings/me'), e('patch', '/bookings/{id:1}/cancel', { reason: 'zap' }),
    e('post', '/sessions', { portCode: 'ZAP01-2', amountLimit: 20000 }), e('get', '/sessions/me'),
    e('get', `/sessions/{id:${ids.session}}`), e('post', `/sessions/{id:${ids.session}}/stop`),
    e('post', `/sessions/{id:${ids.session}}/force-close`, { energyKwh: 1, note: 'zap' }),
    e('get', '/wallet'), e('post', '/wallet/topup', { amount: 50000 }),
    e('get', '/payments/{id:1}'), e('get', '/payments/{id:1}/checkout'),
    e('get', '/payments/vnpay-return', null, { vnp_TxnRef: 'zap', vnp_ResponseCode: '00', vnp_SecureHash: 'zap' }),
    e('get', '/payments/vnpay-ipn', null, { vnp_TxnRef: 'zap', vnp_Amount: '100', vnp_SecureHash: 'zap' }),
    e('get', '/incidents', null, { status: 'open' }), e('patch', `/incidents/{id:${ids.incident}}/resolve`, { note: 'zap' }),
    e('get', '/reports/revenue', null, { from: '2026-12-01', to: '2026-12-31' }),
    e('get', '/reports/usage', null, { from: '2026-12-01', to: '2026-12-31' }),
    e('post', '/assistant/chat', { message: 'xin chào' }),
  ];
  const schemaOf = (v) => {
    if (Array.isArray(v)) return { type: 'array', items: schemaOf(v[0]) };
    if (v && typeof v === 'object') {
      return { type: 'object', properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, schemaOf(x)])) };
    }
    return { type: Number.isInteger(v) ? 'integer' : typeof v, example: v };
  };
  const paths = {};
  for (const { method, url, body, query } of list) {
    const parameters = [];
    const clean = url.replace(/\{(\w+):([^}]+)\}/g, (_m, name, value) => {
      parameters.push({ name, in: 'path', required: true, schema: { type: 'string' }, example: value });
      return `{${name}}`;
    });
    for (const [name, value] of Object.entries(query ?? {})) {
      parameters.push({ name, in: 'query', schema: { type: 'string' }, example: value });
    }
    (paths[clean] ??= {})[method] = {
      parameters,
      ...(body ? { requestBody: { content: { 'application/json': { schema: schemaOf(body), example: body } } } } : {}),
      responses: { 200: { description: 'ok' } },
    };
  }
  return { openapi: '3.0.3', info: { title: 'SacDau', version: '1' }, servers: [{ url: `http://host.docker.internal:${PORT}` }], paths };
};

const main = async () => {
  const outDir = process.argv[2];
  if (outDir === '--drop') {
    await recreateDb(false);
    console.log(`Đã xoá DB ${SCAN_DB}`);
    return;
  }
  if (!outDir) throw new Error('Thiếu thư mục ghi token (để ngoài repo)');
  await recreateDb(true);
  const migrated = spawnSync(process.execPath, [load.resolve('node-pg-migrate/bin/node-pg-migrate'), 'up'], {
    cwd: backendDir, env: process.env, encoding: 'utf8',
  });
  if (migrated.status !== 0) throw new Error(`Migration lỗi: ${migrated.stderr}`);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const ids = await seed(pool);
  await pool.end();

  const { signAccessToken } = load('./src/services/token');
  for (const role of ['admin', 'owner', 'driver']) {
    fs.writeFileSync(path.join(outDir, `token-${role}.txt`), signAccessToken(ids[role], role));
  }
  fs.writeFileSync(path.join(outDir, 'openapi.json'), JSON.stringify(openapi(ids), null, 2));
  load('./src/server.js');
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
