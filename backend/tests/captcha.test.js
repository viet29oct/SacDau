const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { resetDb } = require('./helpers');
const { assertCaptchaConfig } = require('../src/middleware/captcha');

// Không gọi Cloudflare thật: thay fetch bằng mock trả kết quả siteverify
const mockSiteverify = (body) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({ json: async () => body });

const newDriver = { name: 'Tài xế', email: 'cap@example.com', password: 'matkhau123' };

beforeEach(async () => {
  await resetDb();
  process.env.TURNSTILE_SECRET_KEY = 'test_turnstile_secret';
});
afterEach(() => {
  delete process.env.TURNSTILE_SECRET_KEY;
  jest.restoreAllMocks();
});
afterAll(() => pool.end());

describe('Captcha Turnstile ở /auth/login và /auth/register', () => {
  it('không có TURNSTILE_SECRET_KEY -> bỏ qua captcha, không gọi Cloudflare', async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const fetchSpy = jest.spyOn(global, 'fetch');
    const res = await request(app).post('/auth/register').send(newDriver);
    expect(res.status).toBe(201);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(['/auth/register', '/auth/login'])('%s thiếu captchaToken -> 400 CAPTCHA_FAILED', async (path) => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const res = await request(app).post(path).send(newDriver);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CAPTCHA_FAILED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('token quá dài -> 400, không gọi Cloudflare', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const res = await request(app).post('/auth/register').send({ ...newDriver, captchaToken: 'x'.repeat(2049) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CAPTCHA_FAILED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Cloudflare báo token sai -> 400 CAPTCHA_FAILED, không tạo tài khoản', async () => {
    mockSiteverify({ success: false, 'error-codes': ['invalid-input-response'] });
    const res = await request(app).post('/auth/register').send({ ...newDriver, captchaToken: 'tok' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CAPTCHA_FAILED');
    const { rows } = await pool.query('SELECT 1 FROM users');
    expect(rows).toHaveLength(0);
  });

  it('không gọi được Cloudflare -> 503 CAPTCHA_UNAVAILABLE (chặn, không cho qua)', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    const res = await request(app).post('/auth/register').send({ ...newDriver, captchaToken: 'tok' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CAPTCHA_UNAVAILABLE');
  });

  it('token đúng -> đăng ký rồi đăng nhập được; gửi secret + token lên siteverify', async () => {
    const fetchSpy = mockSiteverify({ success: true });
    const reg = await request(app).post('/auth/register').send({ ...newDriver, captchaToken: 'tok-1' });
    expect(reg.status).toBe(201);

    const login = await request(app)
      .post('/auth/login')
      .send({ email: newDriver.email, password: newDriver.password, captchaToken: 'tok-2' });
    expect(login.status).toBe(200);

    const [url, init] = fetchSpy.mock.calls[1];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(init.body.get('secret')).toBe('test_turnstile_secret');
    expect(init.body.get('response')).toBe('tok-2');
  });
});

describe('assertCaptchaConfig lúc khởi động', () => {
  it('production thiếu TURNSTILE_SECRET_KEY -> dừng server', () => {
    expect(() => assertCaptchaConfig({ NODE_ENV: 'production' })).toThrow(/TURNSTILE_SECRET_KEY/);
    expect(() => assertCaptchaConfig({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: '' })).toThrow();
  });

  it('production có secret, hoặc không phải production -> chạy bình thường', () => {
    expect(() => assertCaptchaConfig({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 's' })).not.toThrow();
    expect(() => assertCaptchaConfig({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => assertCaptchaConfig({})).not.toThrow();
  });
});
