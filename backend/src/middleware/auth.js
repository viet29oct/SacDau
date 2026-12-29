const { query } = require('../db');
const { verifyAccessToken } = require('../services/token');
const { ACCESS_COOKIE, readCookie } = require('../services/authCookies');
const { AppError } = require('../utils/http');

// Xác thực token rồi đọc lại is_active + role từ DB mỗi request: admin khoá tài khoản hoặc đổi
// quyền thì có hiệu lực ngay, không phải chờ access token (15 phút) hết hạn.
// Trình duyệt gửi token bằng cookie, script/test gửi header Bearer. Có cả hai thì dùng header.
const authMiddleware = (req, _res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : readCookie(req, ACCESS_COOKIE);
  if (!token) {
    next(new AppError(401, 'UNAUTHORIZED', 'Thiếu access token'));
    return;
  }
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    next(err);
    return;
  }
  query('SELECT id, role, is_active, token_version FROM users WHERE id = $1', [Number(payload.sub)])
    .then(({ rows }) => {
      const user = rows[0];
      if (!user || !user.is_active) {
        throw new AppError(401, 'UNAUTHORIZED', 'Tài khoản không còn tồn tại hoặc đã bị khoá');
      }
      if (user.token_version !== payload.ver) {
        throw new AppError(401, 'UNAUTHORIZED', 'Mật khẩu đã đổi, hãy đăng nhập lại');
      }
      req.user = { id: user.id, role: user.role };
      next();
    })
    .catch(next);
};

// Dùng sau authMiddleware: rbacMiddleware('admin'), rbacMiddleware('owner', 'admin')...
const rbacMiddleware =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Chưa đăng nhập'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError(403, 'FORBIDDEN', 'Không đủ quyền'));
      return;
    }
    next();
  };

// Chống IDOR: chỉ chủ sở hữu tài nguyên hoặc admin được thao tác
const assertOwnerOrAdmin = (user, ownerId) => {
  if (user.role !== 'admin' && user.id !== ownerId) {
    throw new AppError(403, 'FORBIDDEN', 'Không có quyền trên tài nguyên này');
  }
};

module.exports = { authMiddleware, rbacMiddleware, assertOwnerOrAdmin };
