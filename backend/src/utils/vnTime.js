const { AppError } = require('./http');
const rules = require('../config/rules');

const VN_OFFSET_MS = rules.SERVICE_TZ_OFFSET_MINUTES * rules.MINUTE_MS;

// [đầu ngày, đầu ngày hôm sau) theo giờ VN cho chuỗi YYYY-MM-DD (mặc định: hôm nay)
const vnDayRange = (dateStr, now = new Date()) => {
  let parts;
  if (dateStr) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
    if (!match) throw new AppError(400, 'VALIDATION_ERROR', 'date phải có dạng YYYY-MM-DD');
    parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    const vn = new Date(now.getTime() + VN_OFFSET_MS);
    parts = [vn.getUTCFullYear(), vn.getUTCMonth() + 1, vn.getUTCDate()];
  }
  const [y, m, d] = parts;
  const utcMidnight = new Date(Date.UTC(y, m - 1, d));
  // Date.UTC tự cuộn ngày không tồn tại (2026-13-45 thành 14/02/2027), dựng xong phải so lại
  if (utcMidnight.getUTCFullYear() !== y || utcMidnight.getUTCMonth() !== m - 1 || utcMidnight.getUTCDate() !== d) {
    throw new AppError(400, 'VALIDATION_ERROR', 'date không phải ngày hợp lệ');
  }
  const from = new Date(utcMidnight.getTime() - VN_OFFSET_MS);
  return { from, to: new Date(from.getTime() + 24 * 60 * rules.MINUTE_MS) };
};

module.exports = { vnDayRange };
