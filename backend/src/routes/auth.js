const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../db');
const { verifyRefreshToken } = require('../services/token');
const { REFRESH_COOKIE, clearAuthCookies, readCookie, setAccessCookie, setAuthCookies } = require('../services/authCookies');
const { emailTakenError, findUserByEmail, findUserById, isUniqueViolation, toUser } = require('../services/users');
const { logAudit } = require('../services/audit');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { loginRateLimiter, registerRateLimiter } = require('../middleware/rateLimiter');
const { verifyCaptcha } = require('../middleware/captcha');
const { loginSchema, registerSchema } = require('../validation/schemas');
const { validateBody } = require('../validation/validate');

const router = Router();

const BCRYPT_ROUNDS = 10;
// Hash giả để khi email không tồn tại vẫn tốn thời gian bcrypt.compare như bình thường,
// tránh dò email qua thời gian phản hồi
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_ROUNDS);

// Token chỉ đi trong cookie HttpOnly, body chỉ có user (docs/contracts.md mục 4)
const signIn = (req, res, user, status = 200) => {
  setAuthCookies(req, res, user);
  ok(res, { user: toUser(user) }, status);
};

router.post(
  '/auth/register',
  registerRateLimiter,
  verifyCaptcha,
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const { name, email, password } = req.body;

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    try {
      // Tự đăng ký luôn là tài xế — owner do admin tạo (POST /users), admin tạo bằng script
      const { rows } = await query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'driver') RETURNING *`,
        [name, email, passwordHash],
      );
      await logAudit(rows[0].id, 'auth.register', { email, role: 'driver' });
      signIn(req, res, rows[0], 201);
    } catch (err) {
      if (isUniqueViolation(err)) throw emailTakenError();
      throw err;
    }
  }),
);

router.post(
  '/auth/login',
  loginRateLimiter,
  verifyCaptcha,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    const user = await findUserByEmail(normalizedEmail);
    const match = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    // Cùng 1 thông báo cho sai email và sai mật khẩu -> không lộ email nào đã đăng ký
    if (!user || !match) {
      await logAudit(user?.id ?? null, 'auth.login', { email: normalizedEmail, success: false });
      throw new AppError(401, 'UNAUTHORIZED', 'Email hoặc mật khẩu không đúng');
    }
    // Chỉ báo "đã khoá" sau khi đúng mật khẩu -> không lộ trạng thái tài khoản cho người đoán mò
    if (!user.is_active) {
      await logAudit(user.id, 'auth.login', { email: normalizedEmail, success: false, reason: 'disabled' });
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Tài khoản đã bị khoá, liên hệ quản trị viên');
    }
    await logAudit(user.id, 'auth.login', { email: normalizedEmail, success: true });
    signIn(req, res, user);
  }),
);

router.post(
  '/auth/refresh',
  asyncHandler(async (req, res) => {
    try {
      const refreshToken = readCookie(req, REFRESH_COOKIE);
      if (!refreshToken) throw new AppError(401, 'UNAUTHORIZED', 'Chưa đăng nhập');
      const payload = verifyRefreshToken(refreshToken);
      // Lấy role mới nhất từ DB (role có thể đã đổi, user có thể đã bị xoá)
      const user = await findUserById(Number(payload.sub));
      if (!user || !user.is_active) {
        throw new AppError(401, 'UNAUTHORIZED', 'Tài khoản không còn tồn tại hoặc đã bị khoá');
      }
      if (user.token_version !== payload.ver) {
        throw new AppError(401, 'UNAUTHORIZED', 'Mật khẩu đã đổi, hãy đăng nhập lại');
      }
      setAccessCookie(req, res, user);
      ok(res, { user: toUser(user) });
    } catch (err) {
      // Chỉ 401 mới xoá cookie (token chết, tài khoản khoá/đã xoá). DB lỗi thoáng qua mà cũng xoá
      // thì người dùng bị đăng xuất oan dù refresh token còn hạn.
      if (err instanceof AppError && err.status === 401) clearAuthCookies(req, res);
      throw err;
    }
  }),
);

// Không cần access token còn hạn: hết hạn rồi vẫn phải xoá được cookie
router.post('/auth/logout', (req, res) => {
  clearAuthCookies(req, res);
  ok(res, null);
});

module.exports = router;
