const jwt = require('jsonwebtoken');
const { signAccessToken, signRefreshToken } = require('./token');

// Token để trong cookie HttpOnly thay vì localStorage: JS của trang (kể cả mã XSS) không đọc được.
// Xem docs/contracts.md mục 4 "Tài khoản".
const ACCESS_COOKIE = 'sd_access';
const REFRESH_COOKIE = 'sd_refresh';
// Refresh token chỉ cần tới /auth/refresh và /auth/logout, không đi kèm mọi request
const REFRESH_PATH = '/auth';

const baseOptions = (req, path) => ({
  httpOnly: true,
  // Frontend và API cùng site (apex + api.*, hoặc localhost khác cổng) nên Strict vẫn gửi được
  sameSite: 'strict',
  // Local chạy http thì không đặt Secure, trình duyệt sẽ bỏ cookie. Sau nginx/cloudflared req.secure = true
  secure: req.secure || process.env.NODE_ENV === 'production',
  path,
});

const withExpiry = (options, token) => ({ ...options, expires: new Date(jwt.decode(token).exp * 1000) });

// Cookie access là cookie phiên, cố ý không hết hạn cùng token: nếu trình duyệt tự xoá cookie lúc token hết
// hạn thì request/WebSocket sau đó đi lên như khách, server không trả 401/4401 nên frontend không biết mà refresh.
// Token hết hạn vẫn bị verifyAccessToken chặn.
const setAccessCookie = (req, res, user) => {
  res.cookie(ACCESS_COOKIE, signAccessToken(user.id, user.role, user.token_version), baseOptions(req, '/'));
};

const setAuthCookies = (req, res, user) => {
  setAccessCookie(req, res, user);
  const refresh = signRefreshToken(user.id, user.role, user.token_version);
  res.cookie(REFRESH_COOKIE, refresh, withExpiry(baseOptions(req, REFRESH_PATH), refresh));
};

const clearAuthCookies = (req, res) => {
  res.clearCookie(ACCESS_COOKIE, baseOptions(req, '/'));
  res.clearCookie(REFRESH_COOKIE, baseOptions(req, REFRESH_PATH));
};

// Tự đọc header Cookie cho khỏi thêm cookie-parser; req là request Express hoặc upgrade request của ws
const readCookie = (req, name) => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
};

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  setAccessCookie,
  setAuthCookies,
  clearAuthCookies,
  readCookie,
};
