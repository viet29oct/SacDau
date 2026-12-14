const { logger } = require('../logger');
const { AppError, asyncHandler } = require('../utils/http');

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;
// Turnstile nói token dài tối đa 2048 ký tự
const MAX_TOKEN_LENGTH = 2048;

// Cloudflare Turnstile cho /auth/login, /auth/register. Token lấy từ body.captchaToken.
// Để trống TURNSTILE_SECRET_KEY thì bỏ qua (test tự động, chạy localhost không có key).
// Cloudflare không trả lời được thì chặn luôn, không cho qua: captcha mà mở được khi lỗi
// mạng thì kẻ dò mật khẩu chỉ cần làm nghẽn đường tới Cloudflare.
const verifyCaptcha = asyncHandler(async (req, _res, next) => {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return next();

  const token = req.body?.captchaToken;
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new AppError(400, 'CAPTCHA_FAILED', 'Chưa xác minh captcha, vui lòng thử lại');
  }

  let result;
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token, remoteip: req.ip ?? '' }),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    result = await res.json();
  } catch (err) {
    logger.warn({ err: err.message }, 'Không gọi được Turnstile siteverify');
    throw new AppError(503, 'CAPTCHA_UNAVAILABLE', 'Chưa kiểm tra được captcha, vui lòng thử lại sau');
  }

  if (result?.success !== true) {
    logger.info({ path: req.path, codes: result?.['error-codes'] }, 'Captcha không hợp lệ');
    throw new AppError(400, 'CAPTCHA_FAILED', 'Captcha không hợp lệ hoặc đã hết hạn, vui lòng thử lại');
  }
  next();
});

// Gọi lúc khởi động server. Production mà quên secret thì captcha tắt im lặng,
// nên dừng hẳn còn hơn chạy mà không ai biết.
function assertCaptchaConfig(env = process.env) {
  if (env.NODE_ENV === 'production' && !env.TURNSTILE_SECRET_KEY) {
    throw new Error('Thiếu biến môi trường TURNSTILE_SECRET_KEY (bắt buộc khi NODE_ENV=production)');
  }
}

module.exports = { verifyCaptcha, assertCaptchaConfig };
