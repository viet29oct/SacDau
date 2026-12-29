const jwt = require('jsonwebtoken');
const { AppError } = require('../utils/http');

const requireEnv = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
};

// Access và refresh ký bằng 2 secret khác nhau -> không thể dùng refresh token thay access token và ngược lại
const accessSecret = () => requireEnv('JWT_SECRET');
const refreshSecret = () => requireEnv('JWT_REFRESH_SECRET');

const accessExpiresIn = () => process.env.JWT_ACCESS_EXPIRES_IN ?? '15m';
const refreshExpiresIn = () => process.env.JWT_REFRESH_EXPIRES_IN ?? '7d';

// ver = users.token_version lúc ký. Đổi mật khẩu làm số trong DB tăng, token cũ lệch số nên bị từ chối
const signAccessToken = (userId, role, version = 0) =>
  jwt.sign({ role, ver: version }, accessSecret(), {
    subject: String(userId),
    expiresIn: accessExpiresIn(),
    algorithm: 'HS256',
  });

const signRefreshToken = (userId, role, version = 0) =>
  jwt.sign({ role, ver: version }, refreshSecret(), {
    subject: String(userId),
    expiresIn: refreshExpiresIn(),
    algorithm: 'HS256',
  });

const verify = (token, secret) => {
  try {
    // Chốt cứng thuật toán, chặn kiểu tấn công đổi "alg" trong header token
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub) throw new Error('payload không hợp lệ');
    // Token ký trước khi có ver thì coi như 0, khớp giá trị mặc định của cột
    return { sub: payload.sub, role: payload.role, ver: payload.ver ?? 0 };
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Token không hợp lệ hoặc đã hết hạn');
  }
};

const verifyAccessToken = (token) => verify(token, accessSecret());
const verifyRefreshToken = (token) => verify(token, refreshSecret());

module.exports = { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken };
