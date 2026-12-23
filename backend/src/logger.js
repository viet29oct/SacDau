const pino = require('pino');

// Im lặng khi chạy jest để không làm rối output test (Jest tự set NODE_ENV=test)
const level = process.env.NODE_ENV === 'test' ? 'silent' : process.env.LOG_LEVEL ?? 'info';

// pino-http ghi nguyên header của mỗi request. Token nằm trong đó thì ai đọc được log cũng đăng nhập được thay.
const REDACT = ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'];

const logger = pino({
  level,
  redact: REDACT,
  transport:
    process.env.NODE_ENV === 'production' ? undefined : { target: 'pino-pretty', options: { colorize: true } },
});

module.exports = { REDACT, logger };
