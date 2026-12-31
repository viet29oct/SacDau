const { logger } = require('../logger');
const rules = require('../config/rules');
const { expireHolds, resendReserves } = require('./bookingJobs');
const { runWatchdog } = require('./watchdog');
const { expireCommands } = require('./deviceCommands');
const { runSessionJobs } = require('./sessionJobs');
const { reconcileTopups } = require('./topupReconcile');

// Chạy định kỳ các job nghiệp vụ (lệnh hết hạn, lượt giữ trụ hết giờ, phiên mất tín hiệu, nạp ví hết hạn)
// và watchdog cổng mất kết nối. Khởi động trong server.js — không chạy khi test (test gọi job trực tiếp).
let timers = [];

const safeRun = (name, fn) => () => {
  fn().catch((err) => logger.error({ err }, `scheduler: ${name} lỗi`));
};

const start = ({ getMqttState }) => {
  const startedAt = Date.now();
  const interval = rules.WATCHDOG_INTERVAL_SECONDS * 1000;
  const expireJob = safeRun('lệnh hết hạn', () => expireCommands({ now: new Date() }));
  // Chạy ngay 1 lần: lệnh còn pending từ trước khi backend khởi động lại được xử lý luôn
  expireJob();
  timers = [
    setInterval(expireJob, rules.COMMAND_SCAN_SECONDS * 1000),
    setInterval(
      safeRun('phiên mất tín hiệu', () =>
        runSessionJobs({ now: new Date(), startedAt, brokerConnectedSince: getMqttState().connectedSince }),
      ),
      interval,
    ),
    setInterval(safeRun('lượt giữ hết hạn', () => expireHolds({ now: new Date() })), interval),
    setInterval(safeRun('đèn giữ trụ', () => resendReserves({ now: new Date() })), interval),
    setInterval(safeRun('nạp ví hết hạn', () => reconcileTopups({ now: new Date() })), 30 * 1000),
    setInterval(
      safeRun('watchdog', () =>
        runWatchdog({ now: new Date(), startedAt, brokerConnectedSince: getMqttState().connectedSince }),
      ),
      interval,
    ),
  ];
};

const stop = () => {
  timers.forEach(clearInterval);
  timers = [];
};

module.exports = { start, stop };
