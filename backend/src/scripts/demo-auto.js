// Tự chạy phần "hậu trường" của buổi demo để người trình bày chỉ thao tác trên giao diện:
//   - giả lập trạm ST01 gửi heartbeat MQTT mỗi 5 giây (như fake-station)
//   - giao dịch VNPay đang chờ của trạm -> vài giây sau tự gửi IPN đã ký (như fake-ipn)
//   - lượt đặt chỗ vừa check-in -> cắm sạc ở cổng đó, sạc CHARGE_SECONDS giây rồi rút
//   - phiên vừa được trả tiền -> cắm sạc cổng còn lại khi chưa ai check-in (phiên trái phép), rồi rút
// Ctrl+C để dừng; dừng hẳn thì sau 60–90 giây các cổng thành "Mất kết nối".
//
// Chạy mạch Wokwi thì dùng `npm run demo:ipn` (thêm --ipn-only): chỉ tự xác nhận VNPay, không nối MQTT,
// cắm/rút do người demo bấm nút trên mạch. Chạy cả hai cùng nối ST01 thì trạng thái cổng đá nhau.
//
// Dùng: npm run demo:auto | npm run demo:ipn
// Cần: backend đang chạy, mosquitto/stations.local có ST01=<mật khẩu MQTT trạm>
require('dotenv/config');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');
const pool = require('../db');
const { query } = require('../db');

const STATION = 'ST01';
const PORTS = 2;
const HEARTBEAT_MS = 5000;
const TICK_MS = 2000;
const POWER_KW = 7.4;
const IPN_DELAY_SECONDS = 3;
const CHARGE_SECONDS = 30;
const UNAUTHORIZED_DELAY_SECONDS = 8;
const UNAUTHORIZED_SECONDS = 25;
const API = `http://localhost:${process.env.PORT ?? 3000}`;
const IPN_ONLY = process.argv.includes('--ipn-only');

const file = path.join(__dirname, '..', '..', '..', 'mosquitto', 'stations.local');
const match = fs.existsSync(file) && fs.readFileSync(file, 'utf8').match(new RegExp(`^${STATION}=(\\S+)`, 'm'));
if (!match && !IPN_ONLY) {
  console.error(`Thiếu mật khẩu MQTT của trạm ${STATION} trong mosquitto/stations.local`);
  process.exit(1);
}

const ports = {};
for (let i = 1; i <= PORTS; i += 1) ports[i] = { status: 'idle', energyKwh: 0, unplugAt: null };

const startedAt = new Date();
const ipnSent = new Set();
const bookingsPlugged = new Set();
const paidSessionsSeen = new Set();
let unauthorizedAt = null;

const log = (msg) => console.log(new Date().toLocaleTimeString('vi-VN'), msg);

// Ký giống services/vnpay.js
const signVnpay = (params) => {
  const keys = Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort();
  const data = keys.map((k) => `${k}=${encodeURIComponent(String(params[k])).replace(/%20/g, '+')}`).join('&');
  return crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(data, 'utf-8').digest('hex');
};

const client = IPN_ONLY
  ? null
  : mqtt.connect(process.env.MQTT_BROKER_URL ?? 'mqtt://localhost:1883', {
      username: STATION,
      password: match[1],
      clientId: `${STATION}-auto-${process.pid}`,
    });

function publishAll() {
  for (const [num, port] of Object.entries(ports)) {
    if (port.status === 'charging') port.energyKwh += (POWER_KW * HEARTBEAT_MS) / 3_600_000;
    const payload = {
      stationId: STATION,
      portId: Number(num),
      status: port.status,
      powerKw: port.status === 'charging' ? POWER_KW : 0,
      energyKwh: Number(port.energyKwh.toFixed(3)),
      temperature: 30,
      timestamp: new Date().toISOString(),
    };
    client.publish(`stations/${STATION}/status`, JSON.stringify(payload), { qos: 1 });
  }
}

function plug(num, seconds, why) {
  ports[num].status = 'charging';
  ports[num].unplugAt = Date.now() + seconds * 1000;
  log(`cắm sạc cổng ${num} (${why}), rút sau ${seconds} giây`);
  publishAll();
}

// Giao dịch đang chờ của trạm (cọc hoặc phiên) -> giả VNPay gọi IPN, đi đúng đường xác nhận của backend
async function confirmPayments() {
  const { rows } = await query(
    `SELECT p.id, p.purpose, p.amount, p.vnpay_txn_ref FROM payments p
       LEFT JOIN bookings b ON b.id = p.booking_id
       LEFT JOIN charging_sessions cs ON cs.id = p.charging_session_id
       JOIN ports pt ON pt.id = COALESCE(b.port_id, cs.port_id)
       JOIN stations s ON s.id = pt.station_id
      WHERE s.code = $1 AND p.status = 'pending'
        AND (p.expires_at IS NULL OR p.expires_at > now())
        AND p.created_at < now() - make_interval(secs => $2)`,
    [STATION, IPN_DELAY_SECONDS],
  );
  for (const p of rows) {
    if (ipnSent.has(p.id)) continue;
    ipnSent.add(p.id);
    const params = {
      vnp_TxnRef: p.vnpay_txn_ref,
      vnp_Amount: String(Math.round(Number(p.amount) * 100)),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: `DEMO${p.id}`,
    };
    const url = `${API}/payments/vnpay-ipn?${new URLSearchParams({ ...params, vnp_SecureHash: signVnpay(params) })}`;
    const result = await fetch(url).then((r) => r.json());
    const what = p.purpose === 'booking_deposit' ? 'cọc' : 'tiền phiên';
    log(`VNPay xác nhận ${what} ${Number(p.amount).toLocaleString('vi-VN')}đ: ${result.Message ?? result.RspCode}`);
  }
}

// Lượt vừa check-in mà cổng chưa có phiên -> tài xế cắm súng
async function plugCheckedIn() {
  const { rows } = await query(
    `SELECT b.id, pt.port_number FROM bookings b
       JOIN ports pt ON pt.id = b.port_id
       JOIN stations s ON s.id = pt.station_id
      WHERE s.code = $1 AND b.status = 'checked_in'
        AND NOT EXISTS (SELECT 1 FROM charging_sessions cs WHERE cs.booking_id = b.id)`,
    [STATION],
  );
  for (const b of rows) {
    if (bookingsPlugged.has(b.id) || ports[b.port_number]?.status !== 'idle') continue;
    bookingsPlugged.add(b.id);
    plug(b.port_number, CHARGE_SECONDS, `lượt #${b.id} đã check-in`);
  }
}

// Tài xế vừa trả tiền phiên -> lát sau có người cắm cổng còn lại mà không check-in
async function scheduleUnauthorized() {
  const { rows } = await query(
    `SELECT p.id, pt.port_number FROM payments p
       JOIN charging_sessions cs ON cs.id = p.charging_session_id
       JOIN ports pt ON pt.id = cs.port_id
       JOIN stations s ON s.id = pt.station_id
      WHERE s.code = $1 AND p.purpose = 'session' AND p.status = 'success' AND p.paid_at > $2`,
    [STATION, startedAt],
  );
  for (const p of rows) {
    if (paidSessionsSeen.has(p.id)) continue;
    paidSessionsSeen.add(p.id);
    const other = Object.keys(ports).find((n) => Number(n) !== p.port_number) ?? '2';
    unauthorizedAt = { port: other, at: Date.now() + UNAUTHORIZED_DELAY_SECONDS * 1000 };
    log(`phiên đã trả tiền, ${UNAUTHORIZED_DELAY_SECONDS} giây nữa cắm cổng ${other} không check-in`);
  }
  if (unauthorizedAt && Date.now() >= unauthorizedAt.at && ports[unauthorizedAt.port].status === 'idle') {
    plug(unauthorizedAt.port, UNAUTHORIZED_SECONDS, 'chưa ai check-in, phiên trái phép');
    unauthorizedAt = null;
  }
}

function unplugDue() {
  for (const [num, port] of Object.entries(ports)) {
    if (port.status === 'charging' && port.unplugAt && Date.now() >= port.unplugAt) {
      port.status = 'idle';
      port.unplugAt = null;
      log(`rút sạc cổng ${num} (${port.energyKwh.toFixed(3)} kWh)`);
      publishAll();
    }
  }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    await confirmPayments();
    if (!IPN_ONLY) {
      unplugDue();
      await plugCheckedIn();
      await scheduleUnauthorized();
    }
  } catch (err) {
    log(`lỗi: ${err.message}`);
  } finally {
    busy = false;
  }
}

if (IPN_ONLY) {
  log('Chỉ tự xác nhận VNPay; cắm/rút sạc bằng nút trên mạch Wokwi. Ctrl+C để dừng.');
  setInterval(tick, TICK_MS);
} else {
  client.on('connect', () => {
    log(`Đã nối broker bằng ${STATION}, mọi cổng rảnh. Thao tác trên giao diện, Ctrl+C để dừng.`);
    publishAll();
    setInterval(publishAll, HEARTBEAT_MS);
    setInterval(tick, TICK_MS);
  });
  client.on('error', (err) => {
    console.error('MQTT lỗi:', err.message);
    process.exit(1);
  });
}
process.on('SIGINT', () => {
  log(IPN_ONLY ? 'Dừng.' : 'Dừng. Sau 60–90 giây các cổng sẽ "Mất kết nối".');
  const done = () => pool.end().finally(() => process.exit(0));
  if (client) client.end(true, done);
  else done();
});
