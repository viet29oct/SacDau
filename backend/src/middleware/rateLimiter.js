const { rateLimit, MemoryStore } = require('express-rate-limit');
const { fail } = require('../utils/http');
const rules = require('../config/rules');
const { clientIp, sendSecurityAlert } = require('../services/securityAlert');

// Chỉ nhắn ở lần đầu vượt giới hạn, không thì mỗi request bị chặn là một tin
const isFirstBlocked = (req) => req.rateLimit.used === req.rateLimit.limit + 1;

// Chống brute force /auth/login: tối đa 10 lần thử / 15 phút / IP
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    if (isFirstBlocked(req)) {
      // Không await: người dùng không phải chờ Telegram
      sendSecurityAlert(
        `🚨 CẢNH BÁO BẢO MẬT\n\nIP: ${clientIp(req)}\nHành vi: nghi dò mật khẩu\nSố lần thử đăng nhập: ${req.rateLimit.used}\n\nĐã chặn đăng nhập từ IP này, tối đa 15 phút.`,
      );
    }
    fail(res, 429, 'TOO_MANY_REQUESTS', 'Thử đăng nhập quá nhiều lần, vui lòng thử lại sau');
  },
});

// Chống tạo tài khoản rác hàng loạt (mỗi lần đăng ký tốn một lần bcrypt): mặc định 10 lần / giờ / IP.
// Đọc env mỗi request để test (đăng ký hàng chục tài xế từ cùng IP) nâng được giới hạn.
const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: () => Number(process.env.REGISTER_RATE_LIMIT) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    fail(res, 429, 'TOO_MANY_REQUESTS', 'Đăng ký quá nhiều tài khoản, vui lòng thử lại sau');
  },
});

// Có phiên đang mở (máy dùng chung, cookie bị lộ) thì vẫn không dò được mật khẩu hiện tại.
// Đếm theo tài khoản nên phải đặt sau authMiddleware.
const passwordRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    if (isFirstBlocked(req)) {
      sendSecurityAlert(
        `🚨 CẢNH BÁO BẢO MẬT\n\nTài khoản: #${req.user.id}\nIP: ${clientIp(req)}\nHành vi: thử đổi mật khẩu quá nhiều lần, có thể người khác đang dùng phiên đăng nhập này\nSố lần thử: ${req.rateLimit.used}\n\nĐã chặn đổi mật khẩu của tài khoản này, tối đa 15 phút.`,
      );
    }
    fail(res, 429, 'TOO_MANY_REQUESTS', 'Thử đổi mật khẩu quá nhiều lần, vui lòng thử lại sau');
  },
});

// Trợ lý AI: hạn mức miễn phí của Gemini tính chung cả project, một người hỏi dồn là cả web hết lượt.
// Đếm theo tài khoản nên phải đặt sau authMiddleware.
const assistantLimiter = (options, message) =>
  rateLimit({
    ...options,
    keyGenerator: (req) => String(req.user.id),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      fail(res, 429, 'TOO_MANY_REQUESTS', message);
    },
  });
const assistantMinuteLimiter = assistantLimiter(
  { windowMs: 60 * 1000, limit: rules.ASSISTANT_PER_MINUTE },
  'Bạn hỏi trợ lý AI hơi nhanh, chờ một phút rồi hỏi tiếp nhé',
);
const assistantDayStore = new MemoryStore();
const assistantDayLimiter = assistantLimiter(
  { windowMs: 24 * 60 * 60 * 1000, limit: rules.ASSISTANT_PER_DAY, store: assistantDayStore },
  'Bạn đã dùng hết lượt hỏi trợ lý AI hôm nay',
);
// Route tự trả lại lượt khi câu hỏi chưa tốn hạn mức Gemini. Không dùng skipFailedRequests: nó trả lại cả khi
// client ngắt kết nối giữa chừng, mà lúc đó Gemini đã nhận câu hỏi rồi.
const refundAssistantDay = (userId) => assistantDayStore.decrement(String(userId));

module.exports = {
  loginRateLimiter,
  registerRateLimiter,
  passwordRateLimiter,
  assistantMinuteLimiter,
  assistantDayLimiter,
  refundAssistantDay,
};
