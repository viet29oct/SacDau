// Giả lập một trạm sạc qua MQTT, thay mạch Wokwi khi demo hoặc khi mạch chưa chạy.
// Nhận lệnh start/stop từ server, trả ack, tự ngắt theo contracts.md mục 1 (cùng máy trạng thái với iot/sketch.ino).
//
// Dùng: npm run fake-station -- [--station ST01] [--ports 2] [--power 1=22] [--power 2=60] [--offline-cutoff 600] [temp=30] [hum=60] [jitter]
//   --station         mã trạm = username MQTT (mặc định ST01)
//   --ports           số cổng (mặc định 2)
//   --power n=kW      công suất tối đa cổng n (mặc định 22; riêng ST01 cổng 2 = 60 cho khớp DB)
//   --offline-cutoff  mất broker quá số giây này khi đang sạc thì tự ngắt (mặc định 600)
//   temp=, hum=       nhiệt độ, độ ẩm gửi lên (mặc định 30, 60)
//   jitter            công suất gửi lên nhảy qua lại để thử sự cố power_unstable
// Lệnh gõ khi đang chạy: plug n | unplug n | full n | resume n | temp <độ C> | fault n | offline <giây> | status | help
// Cần: mosquitto/stations.local có dòng <mã trạm>=<mật khẩu MQTT trạm> (xem mosquitto/README.md)
require('dotenv/config');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mqtt = require('mqtt');

const HEARTBEAT_MS = 5000;
const TICK_MS = 1000;
const PLUG_WAIT_MS = 120000;
const OVERHEAT_C = 80;
const DEFAULT_KW = 22;
const RECENT_COMMANDS = 8;
const ACTIONS = ['start', 'stop', 'reserve', 'release'];

const HELP = `Lệnh:
  plug <n>        cắm súng cổng n
  unplug <n>      rút súng cổng n
  full <n>        giả xe đầy pin: công suất cổng n về 0 (vẫn charging)
  resume <n>      công suất về mức sạc
  temp <độ C>     đặt nhiệt độ của trạm
  fault <n>       bật/tắt lỗi thiết bị cổng n
  offline <giây>  ngắt broker trong số giây này rồi tự nối lại
  status          in trạng thái các cổng
  help            in bảng lệnh`;

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// ===== Tham số =====
const opts = { station: 'ST01', ports: 2, power: {}, offlineCutoffS: 600, temperature: 30, humidity: 60, jitter: false };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--station') opts.station = args[++i];
  else if (arg === '--ports') opts.ports = Number(args[++i]);
  else if (arg === '--offline-cutoff') opts.offlineCutoffS = Number(args[++i]);
  else if (arg === '--power') {
    const [n, kw] = String(args[++i]).split('=');
    opts.power[n] = Number(kw);
  } else if (arg === 'jitter') opts.jitter = true;
  else if (arg.startsWith('temp=')) opts.temperature = Number(arg.slice(5));
  else if (arg.startsWith('hum=')) opts.humidity = Number(arg.slice(4));
  else fail(`Tham số sai: ${arg}`);
}
if (!opts.station || !/^[A-Za-z0-9_-]+$/.test(opts.station)) fail('Mã trạm không hợp lệ');
if (!Number.isInteger(opts.ports) || opts.ports < 1) fail('--ports phải là số nguyên >= 1');
if (!(opts.offlineCutoffS > 0)) fail('--offline-cutoff phải là số giây > 0');

const STATION = opts.station;
const OFFLINE_CUTOFF_MS = opts.offlineCutoffS * 1000;

const file = path.join(__dirname, '..', '..', '..', 'mosquitto', 'stations.local');
const match = fs.existsSync(file) && fs.readFileSync(file, 'utf8').match(new RegExp(`^${STATION}=(\\S+)`, 'm'));
if (!match) fail(`Thiếu mật khẩu MQTT của trạm ${STATION} trong mosquitto/stations.local`);

// ===== Trạng thái =====
const env = { temperature: opts.temperature, humidity: opts.humidity };
const ports = {};
for (let n = 1; n <= opts.ports; n += 1) {
  let portKw = DEFAULT_KW;
  if (STATION === 'ST01' && n === 2) portKw = 60;
  if (opts.power[n] !== undefined) portKw = opts.power[n];
  ports[n] = {
    status: 'idle',
    plugged: false,
    sessionId: null,
    stopReason: null,
    energyKwh: 0,
    maxEnergyKwh: 0,
    chargeKw: 0,
    portKw,
    waiting: null, // hạn chờ cắm súng (ms) sau khi nhận start lúc chưa cắm
    full: false,
    faulty: false,
    reserved: false, // đèn xanh dương: đang có người giữ trụ
    clearSession: false, // bản tin kết thúc phiên đã sẵn sàng, gửi xong thì bỏ sessionId
  };
}
const recent = []; // { commandId, ack } gần nhất, chống chạy lại lệnh khi broker gửi lặp
let offlineSince = null;
let manualOffline = false;
let tick = 0;

const client = mqtt.connect(process.env.MQTT_BROKER_URL ?? 'mqtt://localhost:1883', {
  username: STATION,
  password: match[1],
  clientId: `${STATION}-fake-${process.pid}`,
  clean: true,
  reconnectPeriod: 3000,
});

function reportedKw(port) {
  if (port.status !== 'charging' || port.full) return 0;
  // TODO(spec): phiếu không nói mức jitter; tạm cho nhảy 20% <-> 100% công suất sạc như bản cũ (4 <-> 18 kW)
  if (opts.jitter) return tick % 2 ? port.chargeKw : Number((port.chargeKw * 0.2).toFixed(2));
  return port.chargeKw;
}

function publishStatus(n) {
  const port = ports[n];
  if (!client.connected) return false;
  const payload = {
    stationId: STATION,
    portId: Number(n),
    status: port.status,
    sessionId: port.sessionId,
    stopReason: port.stopReason,
    powerKw: reportedKw(port),
    energyKwh: Number(port.energyKwh.toFixed(3)),
    temperature: env.temperature,
    humidity: env.humidity,
    timestamp: new Date().toISOString(),
  };
  client.publish(`stations/${STATION}/status`, JSON.stringify(payload), { qos: 0 });
  if (port.clearSession) {
    port.sessionId = null;
    port.clearSession = false;
  }
  return true;
}

function publishAll() {
  tick += 1;
  for (const n of Object.keys(ports)) publishStatus(n);
}

function sendAck(ack) {
  if (client.connected) client.publish(`stations/${STATION}/ack`, JSON.stringify(ack), { qos: 0 });
  console.log(`→ ack ${ack.result} ${ack.reason ?? ''}`.trimEnd());
}

function printStatus() {
  const line = Object.entries(ports)
    .map(([n, p]) => {
      let s = `cổng ${n}: ${p.status}`;
      if (p.sessionId !== null) s += ` phiên ${p.sessionId}`;
      if (p.waiting) s += ' (chờ cắm)';
      if (p.reserved) s += ' (đang giữ)';
      if (p.status === 'charging' || p.status === 'finished') s += ` ${p.energyKwh.toFixed(3)}/${p.maxEnergyKwh} kWh`;
      if (p.stopReason) s += ` [${p.stopReason}]`;
      return s;
    })
    .join(' | ');
  console.log(new Date().toLocaleTimeString('vi-VN'), `${env.temperature}°C`, client.connected ? '' : '(mất broker)', line);
}

// ===== Máy trạng thái (phiếu B mục 5.1) =====
function setStatus(n, status) {
  const port = ports[n];
  if (port.status === status) return;
  port.status = status;
  publishStatus(n);
}

// Rút súng ở idle/charging/finished: bản tin idle mang sessionId lần cuối rồi bỏ
function endSessionTo(n, status) {
  const port = ports[n];
  port.status = status;
  if (port.sessionId !== null) port.clearSession = true;
  publishStatus(n);
}

function plug(n) {
  const port = ports[n];
  if (port.plugged) return;
  port.plugged = true;
  if (port.status !== 'idle') return; // đang fault: chỉ nhớ là đã cắm
  if (port.waiting) {
    port.waiting = null;
    setStatus(n, 'charging');
  } else {
    setStatus(n, 'plugged');
  }
}

function unplug(n) {
  const port = ports[n];
  if (!port.plugged) return;
  port.plugged = false;
  if (port.status === 'plugged') setStatus(n, 'idle');
  else if (port.status === 'charging') {
    port.stopReason = 'unplugged';
    endSessionTo(n, 'idle');
  } else if (port.status === 'finished') endSessionTo(n, 'idle');
}

function overheated() {
  return env.temperature !== null && env.temperature >= OVERHEAT_C;
}

// Đưa cổng vào fault hoặc ra khỏi fault theo nhiệt độ và cờ faulty
function checkFault(n) {
  const port = ports[n];
  const bad = overheated() || port.faulty;
  if (bad && port.status !== 'fault') {
    if (port.status === 'charging') port.stopReason = overheated() ? 'over_temp' : 'fault';
    if (port.waiting) {
      // TODO(spec): phiếu không nói phiên đang chờ cắm gặp fault; tạm huỷ chờ, ghi stopReason như đang sạc
      port.waiting = null;
      port.stopReason = overheated() ? 'over_temp' : 'fault';
    }
    setStatus(n, 'fault');
  } else if (!bad && port.status === 'fault') {
    setStatus(n, port.plugged ? 'plugged' : 'idle');
  }
}

function onTick() {
  const now = Date.now();
  for (const [n, port] of Object.entries(ports)) {
    if (port.status === 'charging') {
      if (offlineSince !== null && now - offlineSince > OFFLINE_CUTOFF_MS) {
        port.stopReason = 'offline_timeout';
        port.status = 'finished'; // gửi khi nối lại (publishAll trong 'connect')
        console.log(`cổng ${n}: mất broker quá ${opts.offlineCutoffS}s, tự ngắt`);
        continue;
      }
      port.energyKwh += (port.full ? 0 : port.chargeKw) / 3600;
      if (port.energyKwh >= port.maxEnergyKwh) {
        port.energyKwh = port.maxEnergyKwh;
        port.stopReason = 'energy_limit';
        setStatus(n, 'finished');
      }
    } else if (port.status === 'idle' && port.waiting && now > port.waiting) {
      port.waiting = null;
      port.stopReason = 'plug_timeout';
      port.clearSession = true;
      publishStatus(n);
      // Mất broker thì không gửi được, vẫn bỏ phiên để cổng nhận start mới
      port.sessionId = null;
      port.clearSession = false;
    }
  }
}

// ===== Lệnh từ server (phiếu B mục 5.2) =====
function handleCommand(raw) {
  let cmd;
  try {
    cmd = JSON.parse(raw);
  } catch {
    console.log('← cmd hỏng JSON, bỏ qua');
    return;
  }
  if (!cmd || typeof cmd !== 'object' || !cmd.commandId || cmd.portId === undefined || cmd.portId === null) {
    console.log('← cmd thiếu commandId/portId, bỏ qua');
    return;
  }
  console.log(`← cmd ${cmd.action} cổng ${cmd.portId} phiên ${cmd.sessionId ?? '-'}`);

  const seen = recent.find((r) => r.commandId === cmd.commandId);
  if (seen) {
    sendAck(seen.ack);
    return;
  }

  const ack = decide(cmd);
  recent.push({ commandId: cmd.commandId, ack });
  if (recent.length > RECENT_COMMANDS) recent.shift();
  sendAck(ack);
  if (ack.result === 'accepted' && (cmd.action === 'start' || cmd.action === 'stop')) publishStatus(String(cmd.portId));
}

function decide(cmd) {
  const ack = (result, reason = null) => ({ commandId: cmd.commandId, portId: cmd.portId, result, reason });
  const port = ports[cmd.portId];
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!Number.isInteger(cmd.portId) || !port || !ACTIONS.includes(cmd.action)) return ack('rejected', 'bad_command');
  if (cmd.action === 'start' && (!isNum(cmd.sessionId) || !isNum(cmd.maxEnergyKwh) || !isNum(cmd.maxPowerKw))) {
    return ack('rejected', 'bad_command');
  }

  if (cmd.action === 'start') {
    port.reserved = false;
    if (port.status === 'fault') return ack('rejected', overheated() ? 'over_temp' : 'fault');
    if (port.status === 'charging' || port.waiting) return ack('rejected', 'busy');
    port.energyKwh = 0;
    port.sessionId = cmd.sessionId;
    port.stopReason = null;
    port.maxEnergyKwh = cmd.maxEnergyKwh;
    port.chargeKw = Math.min(cmd.maxPowerKw, port.portKw);
    port.clearSession = false;
    if (port.status === 'idle') port.waiting = Date.now() + PLUG_WAIT_MS;
    else port.status = 'charging';
    return ack('accepted');
  }

  if (cmd.action === 'stop') {
    const running = port.status === 'charging' || port.waiting;
    if (!running || cmd.sessionId !== port.sessionId) return ack('rejected', 'wrong_session');
    port.stopReason = 'remote_stop';
    if (port.waiting) {
      // TODO(spec): phiếu không nói khi nào bỏ sessionId sau stop lúc chờ cắm; tạm bỏ sau bản tin này như plug_timeout
      port.waiting = null;
      port.clearSession = true;
    } else port.status = 'finished';
    return ack('accepted');
  }

  // reserve/release: chỉ bật/tắt đèn xanh dương
  port.reserved = cmd.action === 'reserve';
  console.log(`cổng ${cmd.portId}: đèn giữ trụ ${port.reserved ? 'BẬT' : 'tắt'}`);
  return ack('accepted');
}

// ===== Kết nối =====
client.on('connect', () => {
  offlineSince = null;
  console.log(`Đã nối broker bằng tài khoản ${STATION}. Gõ help để xem lệnh, Ctrl+C để dừng.`);
  // clean session: subscribe lại sau mỗi lần nối
  client.subscribe(`stations/${STATION}/cmd`, { qos: 1 }, (err) => {
    if (err) console.error('Không subscribe được cmd:', err.message);
  });
  publishAll();
});
client.on('close', () => {
  if (offlineSince === null) offlineSince = Date.now();
});
client.on('message', (topic, message) => handleCommand(message.toString()));
client.on('error', (err) => console.error('MQTT lỗi:', err.message));

setInterval(onTick, TICK_MS);
setInterval(() => {
  publishAll();
  printStatus();
}, HEARTBEAT_MS);

// ===== Lệnh gõ tay =====
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const [name, arg] = line.trim().split(/\s+/);
  if (!name) return;
  const n = String(Number(arg));
  const needPort = ['plug', 'unplug', 'full', 'resume', 'fault'];
  if (needPort.includes(name) && !ports[n]) {
    console.log(`Cổng phải từ 1 tới ${opts.ports}`);
    return;
  }
  switch (name) {
    case 'plug': plug(n); break;
    case 'unplug': unplug(n); break;
    case 'full': ports[n].full = true; publishStatus(n); break;
    case 'resume': ports[n].full = false; publishStatus(n); break;
    case 'fault':
      ports[n].faulty = !ports[n].faulty;
      checkFault(n);
      break;
    case 'temp': {
      const t = Number(arg);
      if (!Number.isFinite(t)) {
        console.log('Dạng: temp <độ C>');
        return;
      }
      env.temperature = t;
      for (const k of Object.keys(ports)) checkFault(k);
      publishAll();
      break;
    }
    case 'offline': {
      const s = Number(arg);
      if (!(s > 0) || manualOffline) {
        console.log('Dạng: offline <giây>, chỉ một lần mỗi lúc');
        return;
      }
      manualOffline = true;
      offlineSince = Date.now();
      console.log(`Ngắt broker ${s} giây`);
      client.end(true, () => {
        setTimeout(() => {
          manualOffline = false;
          console.log('Nối lại broker');
          client.reconnect();
        }, s * 1000);
      });
      break;
    }
    case 'status': printStatus(); return;
    case 'help': console.log(HELP); return;
    default: console.log(`Lệnh lạ: ${name}. Gõ help.`); return;
  }
  printStatus();
});
