const { logger } = require('../logger');

const SEND_TIMEOUT_MS = 5000;

// Nhắn cảnh báo bảo mật vào Telegram. Thiếu token hoặc chat id thì bỏ qua.
// Không bao giờ throw: Telegram lỗi thì request của người dùng vẫn phải chạy tiếp.
const sendSecurityAlert = async (text) => {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId } = process.env;
  if (!token || !chatId) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) logger.warn({ status: res.status }, 'Telegram từ chối tin cảnh báo');
  } catch (err) {
    // Chỉ ghi tên lỗi: message có thể chứa URL, mà URL có token
    logger.warn({ error: err.name }, 'Không gửi được cảnh báo Telegram');
  }
};

// Sự kiện gọi lại được liên tục (ai cũng gọi được link IPN) thì mỗi key chỉ nhắn 1 tin trong cooldownMs.
// Tin bị bỏ vẫn còn trong audit_logs.
const lastSentAt = new Map();
const sendSecurityAlertOnce = async (key, cooldownMs, text) => {
  const now = Date.now();
  if (now - (lastSentAt.get(key) ?? -Infinity) < cooldownMs) return;
  lastSentAt.set(key, now);
  await sendSecurityAlert(text);
};

// Node nghe IPv6 nên IP v4 có dạng ::ffff:1.2.3.4
const clientIp = (req) => (req.ip ?? 'không rõ').replace(/^::ffff:/, '');

module.exports = { sendSecurityAlert, sendSecurityAlertOnce, clientIp };
