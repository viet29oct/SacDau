const { frontendOrigins } = require('../config/frontendOrigins');
const { ACCESS_COOKIE, REFRESH_COOKIE, readCookie } = require('../services/authCookies');
const { AppError } = require('../utils/http');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const isTrustedOrigin = (origin) => Boolean(origin) && frontendOrigins().includes(origin);

// Chống CSRF, lớp thứ 2 sau SameSite=Strict: trình duyệt tự gửi cookie đăng nhập theo request,
// nên request ghi mà có cookie thì phải đến từ đúng frontend. Script/test gửi header Bearer, không mang
// cookie nên không bị kiểm. Thiếu Origin cũng chặn: trình duyệt bây giờ luôn gửi Origin với POST/PATCH/DELETE.
const requireTrustedOrigin = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }
  const hasAuthCookie = readCookie(req, ACCESS_COOKIE) || readCookie(req, REFRESH_COOKIE);
  if (hasAuthCookie && !isTrustedOrigin(req.headers.origin)) {
    next(new AppError(403, 'FORBIDDEN', 'Request không đến từ trang SacDau'));
    return;
  }
  next();
};

module.exports = { requireTrustedOrigin, isTrustedOrigin };
