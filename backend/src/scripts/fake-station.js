// Giả lập trạm ST01 gửi trạng thái cổng qua MQTT, thay mạch Wokwi khi demo hoặc khi mạch chưa chạy.
// Gửi heartbeat mỗi 5 giây như firmware (iot/sketch.ino), cổng đang sạc thì energyKwh tăng dần.
// Đổi trạng thái: Ctrl+C rồi chạy lại với tham số mới.
//
// Dùng: npm run fake-station -- 1=charging 2=idle
//       trạng thái: idle | charging | fault (cổng không ghi thì là idle)
// Cần: mosquitto/stations.local có dòng ST01=<mật khẩu MQTT trạm> (xem mosquitto/README.md)
require('dotenv/config');
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');

const STATION = 'ST01';
const PORTS = 2;
const HEARTBEAT_MS = 5000;
const POWER_KW = 7.4;
const STATUSES = ['idle', 'charging', 'fault'];

const file = path.join(__dirname, '..', '..', '..', 'mosquitto', 'stations.local');
const match = fs.existsSync(file) && fs.readFileSync(file, 'utf8').match(new RegExp(`^${STATION}=(\\S+)`, 'm'));
if (!match) {
  console.error(`Thiếu mật khẩu MQTT của trạm ${STATION} trong mosquitto/stations.local`);
  process.exit(1);
}

const ports = {};
for (let i = 1; i <= PORTS; i += 1) ports[i] = { status: 'idle', energyKwh: 0 };
for (const arg of process.argv.slice(2)) {
  const [num, status] = arg.split('=');
  if (!ports[num] || !STATUSES.includes(status)) {
    console.error(`Tham số sai: ${arg} (dạng <số cổng 1-${PORTS}>=<${STATUSES.join('|')}>)`);
    process.exit(1);
  }
  ports[num].status = status;
}

const client = mqtt.connect(process.env.MQTT_BROKER_URL ?? 'mqtt://localhost:1883', {
  username: STATION,
  password: match[1],
  clientId: `${STATION}-fake-${process.pid}`,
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
  const line = Object.entries(ports)
    .map(([n, p]) => `cổng ${n}: ${p.status}${p.status === 'charging' ? ` ${p.energyKwh.toFixed(3)} kWh` : ''}`)
    .join(' | ');
  console.log(new Date().toLocaleTimeString('vi-VN'), line);
}

client.on('connect', () => {
  console.log(`Đã nối broker bằng tài khoản ${STATION}. Ctrl+C để dừng.`);
  publishAll();
  setInterval(publishAll, HEARTBEAT_MS);
});
client.on('error', (err) => {
  console.error('MQTT lỗi:', err.message);
  process.exit(1);
});
