const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const pino = require('pino');
const pinoHttp = require('pino-http');
const app = require('../src/app');
const pool = require('../src/db');
const { REDACT } = require('../src/logger');
const { frontendOrigins } = require('../src/config/frontendOrigins');
const { createAdmin, createUser, readSetCookies, registerUser, resetDb } = require('./helpers');

const ORIGIN = frontendOrigins()[0];
const refreshWith = (refreshToken) =>
  request(app).post('/auth/refresh').set('Origin', ORIGIN).set('Cookie', `sd_refresh=${refreshToken}`);

beforeEach(resetDb);
afterAll(() => pool.end());

describe('POST /auth/register', () => {
  it('tạo user, đặt token vào cookie, không lộ password', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Tài xế A', email: 'A@Example.com ', password: 'matkhau123', role: 'driver' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toEqual({ id: 1, name: 'Tài xế A', email: 'a@example.com', role: 'driver', isActive: true });
    expect(res.body.data).toEqual({ user: expect.any(Object) });
    const cookies = readSetCookies(res);
    expect(cookies.sd_access).toEqual(expect.any(String));
    expect(cookies.sd_refresh).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);

    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = 1');
    expect(rows[0].password_hash).not.toBe('matkhau123');
  });

  it.each(['admin', 'owner'])('không cho tự đăng ký role %s (owner do admin cấp)', async (role) => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Hacker', email: 'h@example.com', password: 'matkhau123', role });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const { rows } = await pool.query('SELECT 1 FROM users');
    expect(rows).toHaveLength(0);
  });

  it('không gửi role -> luôn tạo tài xế', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'C', email: 'c@example.com', password: 'matkhau123' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('driver');
  });

  it('trùng email -> 409 EMAIL_ALREADY_EXISTS', async () => {
    await registerUser();
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'B', email: 'a@example.com', password: 'matkhau123' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it.each([
    [{ email: 'a@example.com', password: 'matkhau123', role: 'driver' }],
    [{ name: 'A', email: 'khong-phai-email', password: 'matkhau123', role: 'driver' }],
    [{ name: 'A', email: 'a@example.com', password: 'ngan', role: 'driver' }],
  ])('body sai -> 400 VALIDATION_ERROR (%j)', async (body) => {
    const res = await request(app).post('/auth/register').send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, data: null, error: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
  });

  it('JSON hỏng -> 400 VALIDATION_ERROR', async () => {
    const res = await request(app).post('/auth/register').set('Content-Type', 'application/json').send('{"name":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('quá giới hạn đăng ký theo IP -> 429 TOO_MANY_REQUESTS', async () => {
    // Limiter riêng (bộ đếm mới), không dùng chung bộ đếm với các test đăng ký khác trong file
    const original = process.env.REGISTER_RATE_LIMIT;
    process.env.REGISTER_RATE_LIMIT = '2';
    try {
      let registerRateLimiter;
      jest.isolateModules(() => {
        ({ registerRateLimiter } = require('../src/middleware/rateLimiter'));
      });
      const mini = express().post('/auth/register', registerRateLimiter, (_req, res) => res.status(201).end());
      expect((await request(mini).post('/auth/register')).status).toBe(201);
      expect((await request(mini).post('/auth/register')).status).toBe(201);
      const blocked = await request(mini).post('/auth/register');
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    } finally {
      process.env.REGISTER_RATE_LIMIT = original;
    }
  });
});

describe('POST /auth/login', () => {
  beforeEach(() => registerUser());

  it('đúng mật khẩu -> trả user, token chỉ nằm trong cookie HttpOnly SameSite=Strict', async () => {
    const res = await request(app).post('/auth/login').send({ email: 'a@example.com', password: 'matkhau123' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ user: expect.objectContaining({ email: 'a@example.com' }) });
    const [access] = res.headers['set-cookie'].filter((c) => c.startsWith('sd_access='));
    const [refresh] = res.headers['set-cookie'].filter((c) => c.startsWith('sd_refresh='));
    expect(access).toMatch(/; Path=\/;/);
    expect(access).toMatch(/HttpOnly/);
    expect(access).toMatch(/SameSite=Strict/);
    expect(access).not.toMatch(/Expires=/);
    expect(refresh).toMatch(/; Path=\/auth;/);
    expect(refresh).toMatch(/Expires=/);
    expect(refresh).toMatch(/HttpOnly/);
    expect(refresh).toMatch(/SameSite=Strict/);
  });

  it('sai mật khẩu và sai email trả cùng 1 lỗi 401', async () => {
    const wrongPass = await request(app).post('/auth/login').send({ email: 'a@example.com', password: 'saimatkhau' });
    const wrongEmail = await request(app).post('/auth/login').send({ email: 'x@example.com', password: 'matkhau123' });
    expect(wrongPass.status).toBe(401);
    expect(wrongEmail.status).toBe(401);
    expect(wrongPass.body.error).toEqual(wrongEmail.body.error);
    expect(wrongPass.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('Route cần token', () => {
  it('không có token -> 401', async () => {
    const res = await request(app).get('/users/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('token rác -> 401', async () => {
    const res = await request(app).get('/users/me').set('Authorization', 'Bearer abc.def.ghi');
    expect(res.status).toBe(401);
  });

  it('token hết hạn -> 401', async () => {
    const { user } = await registerUser();
    const expired = jwt.sign({ role: 'driver', exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET, {
      subject: String(user.id),
    });
    const res = await request(app).get('/users/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('token ký bằng secret khác -> 401', async () => {
    const forged = jwt.sign({ role: 'admin' }, 'secret-cua-ke-gian', { subject: '1' });
    const res = await request(app).get('/users').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('token alg=none -> 401', async () => {
    const none = jwt.sign({ role: 'admin' }, '', { subject: '1', algorithm: 'none' });
    const res = await request(app).get('/users').set('Authorization', `Bearer ${none}`);
    expect(res.status).toBe(401);
  });

  it('refresh token không dùng thay access token được', async () => {
    const { refreshToken } = await registerUser();
    const res = await request(app).get('/users/me').set('Authorization', `Bearer ${refreshToken}`);
    expect(res.status).toBe(401);
  });

  it('token hợp lệ -> 200', async () => {
    const { accessToken } = await registerUser();
    const res = await request(app).get('/users/me').set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: 1, name: 'Tài xế A', email: 'a@example.com', role: 'driver', isActive: true });
  });
});

describe('POST /auth/refresh', () => {
  it('refresh token hợp lệ -> cookie access mới dùng được, body không có token', async () => {
    const { refreshToken } = await registerUser();
    const res = await refreshWith(refreshToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ user: expect.objectContaining({ email: 'a@example.com' }) });
    const { sd_access: accessToken } = readSetCookies(res);
    const me = await request(app).get('/users/me').set('Cookie', `sd_access=${accessToken}`);
    expect(me.status).toBe(200);
  });

  it('không có cookie refresh -> 401', async () => {
    const res = await request(app).post('/auth/refresh').send({ refreshToken: 'gui-trong-body-khong-con-duoc-nhan' });
    expect(res.status).toBe(401);
  });

  it('dùng access token để refresh -> 401 và xoá cookie', async () => {
    const { accessToken } = await registerUser();
    const res = await refreshWith(accessToken);
    expect(res.status).toBe(401);
    expect(readSetCookies(res)).toEqual({ sd_access: '', sd_refresh: '' });
  });

  it('user đã bị xoá -> access token cũng 401, refresh 401 và xoá cookie', async () => {
    const { accessToken, refreshToken } = await registerUser();
    await resetDb();
    const me = await request(app).get('/users/me').set('Cookie', `sd_access=${accessToken}`);
    expect(me.status).toBe(401);
    const res = await refreshWith(refreshToken);
    expect(res.status).toBe(401);
    expect(readSetCookies(res)).toEqual({ sd_access: '', sd_refresh: '' });
  });

  it('DB lỗi lúc refresh -> 500, giữ cookie; DB chạy lại thì token cũ vẫn refresh được', async () => {
    const { refreshToken } = await registerUser();
    // db/index.js giữ sẵn pool.query gốc nên spy pool.query không ăn, phải chặn ở pool.connect
    const connect = jest.spyOn(pool, 'connect').mockImplementation((cb) => cb(new Error('DB down')));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failed = await refreshWith(refreshToken);
      expect(connect).toHaveBeenCalled();
      expect(failed.status).toBe(500);
      expect(failed.headers['set-cookie']).toBeUndefined();
    } finally {
      connect.mockRestore();
      log.mockRestore();
    }
    const retried = await refreshWith(refreshToken);
    expect(retried.status).toBe(200);
  });
});

describe('Tài khoản bị khoá / đổi quyền có hiệu lực ngay', () => {
  it('đúng mật khẩu nhưng tài khoản khoá -> 403 ACCOUNT_DISABLED; sai mật khẩu vẫn 401 như thường', async () => {
    await createUser({ email: 'k@example.com', isActive: false });
    const right = await request(app).post('/auth/login').send({ email: 'k@example.com', password: 'matkhau123' });
    expect(right.status).toBe(403);
    expect(right.body.error.code).toBe('ACCOUNT_DISABLED');
    const wrong = await request(app).post('/auth/login').send({ email: 'k@example.com', password: 'saimatkhau' });
    expect(wrong.status).toBe(401);
  });

  it('access token đang còn hạn bị chặn ngay khi tài khoản bị khoá; refresh cũng bị chặn và xoá cookie', async () => {
    const { user, accessToken, refreshToken } = await registerUser();
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [user.id]);
    const me = await request(app).get('/users/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.status).toBe(401);
    const refreshed = await refreshWith(refreshToken);
    expect(refreshed.status).toBe(401);
    expect(readSetCookies(refreshed)).toEqual({ sd_access: '', sd_refresh: '' });
  });

  it('role lấy từ DB, không tin role trong token: admin bị hạ quyền -> 403 ngay', async () => {
    const admin = await createAdmin();
    await pool.query("UPDATE users SET role = 'driver' WHERE id = $1", [admin.user.id]);
    const res = await request(app).get('/users').set('Authorization', `Bearer ${admin.accessToken}`);
    expect(res.status).toBe(403);
  });
});

describe('Xác thực bằng cookie HttpOnly', () => {
  it('cookie sd_access thay được header Bearer', async () => {
    const { accessToken } = await registerUser();
    const res = await request(app).get('/users/me').set('Cookie', `sd_access=${accessToken}`);
    expect(res.status).toBe(200);
  });

  it('có cả header lẫn cookie thì dùng header', async () => {
    const { accessToken } = await registerUser();
    const res = await request(app)
      .get('/users/me')
      .set('Cookie', `sd_access=${accessToken}`)
      .set('Authorization', 'Bearer abc.def.ghi');
    expect(res.status).toBe(401);
  });

  it('logout xoá cả 2 cookie, không cần access token còn hạn', async () => {
    const res = await request(app).post('/auth/logout').set('Origin', ORIGIN).set('Cookie', 'sd_access=het-han');
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
    const cleared = res.headers['set-cookie'];
    expect(cleared.find((c) => c.startsWith('sd_access=;'))).toMatch(/Path=\/;/);
    expect(cleared.find((c) => c.startsWith('sd_refresh=;'))).toMatch(/Path=\/auth;/);
  });

  it('CORS cho phép gửi cookie từ frontend', async () => {
    const res = await request(app).options('/users/me').set('Origin', ORIGIN).set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });
});

describe('Chống CSRF: request ghi có cookie phải đến từ frontend', () => {
  it('Origin lạ -> 403, không làm gì', async () => {
    const { user, accessToken } = await registerUser();
    const res = await request(app)
      .patch(`/users/${user.id}`)
      .set('Origin', 'https://trang-la.example')
      .set('Cookie', `sd_access=${accessToken}`)
      .send({ name: 'Bị đổi tên' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const { rows } = await pool.query('SELECT name FROM users WHERE id = $1', [user.id]);
    expect(rows[0].name).toBe('Tài xế A');
  });

  it('thiếu Origin -> 403', async () => {
    const { user, accessToken } = await registerUser();
    const res = await request(app).patch(`/users/${user.id}`).set('Cookie', `sd_access=${accessToken}`).send({ name: 'X' });
    expect(res.status).toBe(403);
  });

  it('Origin đúng -> qua', async () => {
    const { user, accessToken } = await registerUser();
    const res = await request(app)
      .patch(`/users/${user.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', `sd_access=${accessToken}`)
      .send({ name: 'Tên mới' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Tên mới');
  });

  it('refresh từ Origin lạ -> 403 (cookie refresh cũng được bảo vệ)', async () => {
    const { refreshToken } = await registerUser();
    const res = await request(app)
      .post('/auth/refresh')
      .set('Origin', 'https://trang-la.example')
      .set('Cookie', `sd_refresh=${refreshToken}`);
    expect(res.status).toBe(403);
  });

  it('GET có cookie từ Origin lạ vẫn qua (không đổi dữ liệu, CORS chặn đọc response)', async () => {
    const { accessToken } = await registerUser();
    const res = await request(app).get('/users/me').set('Origin', 'https://trang-la.example').set('Cookie', `sd_access=${accessToken}`);
    expect(res.status).toBe(200);
  });

  it('header Bearer không mang cookie thì không bị kiểm Origin (script, test)', async () => {
    const { user, accessToken } = await registerUser();
    const res = await request(app).patch(`/users/${user.id}`).set('Authorization', `Bearer ${accessToken}`).send({ name: 'Script' });
    expect(res.status).toBe(200);
  });
});

describe('Log request', () => {
  it('không ghi token ở header authorization, cookie, set-cookie', async () => {
    const lines = [];
    // Logger của app im lặng khi test, nên bọc thêm một lớp pino-http cùng cấu hình che
    const logged = express();
    logged.use(pinoHttp({ logger: pino({ redact: REDACT }, { write: (line) => lines.push(line) }) }), app);

    await registerUser();
    const login = await request(logged).post('/auth/login').send({ email: 'a@example.com', password: 'matkhau123' });
    const cookies = readSetCookies(login);
    await request(logged).get('/users/me').set('Authorization', `Bearer ${cookies.sd_access}`);
    await request(logged).get('/users/me').set('Cookie', `sd_access=${cookies.sd_access}`);

    const log = lines.join('');
    expect(lines).toHaveLength(3);
    expect(log).toContain('/users/me');
    for (const token of [cookies.sd_access, cookies.sd_refresh]) {
      expect(token).toMatch(/^ey/);
      expect(log).not.toContain(token);
    }
  });
});
