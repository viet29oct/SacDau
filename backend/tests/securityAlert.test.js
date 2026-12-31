const express = require('express');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { registerUser, resetDb, simulateIpn } = require('./helpers');

let fetchMock;

beforeEach(() => {
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CHAT_ID = '-100123';
  fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true });
});

afterEach(() => {
  fetchMock.mockRestore();
  process.env.TELEGRAM_BOT_TOKEN = '';
  process.env.TELEGRAM_CHAT_ID = '';
});

afterAll(() => pool.end());

const sentTexts = () => fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body).text);

// Limiter mới cho mỗi test để bộ đếm không dính nhau
const loginApp = () => {
  let loginRateLimiter;
  jest.isolateModules(() => {
    ({ loginRateLimiter } = require('../src/middleware/rateLimiter'));
  });
  return express().post('/auth/login', loginRateLimiter, (_req, res) => res.status(401).end());
};

const tryLogin = async (app, times) => {
  let res;
  for (let i = 0; i < times; i += 1) res = await request(app).post('/auth/login');
  return res;
};

describe('cảnh báo Telegram khi dò mật khẩu', () => {
  it('trong giới hạn thì không nhắn, vượt giới hạn thì nhắn đúng 1 tin', async () => {
    const app = loginApp();
    await tryLogin(app, 10);
    expect(fetchMock).not.toHaveBeenCalled();

    const blocked = await tryLogin(app, 5);
    expect(blocked.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bottest-token/sendMessage');
    const body = JSON.parse(options.body);
    expect(body.chat_id).toBe('-100123');
    expect(body.text).toContain('IP: 127.0.0.1');
  });

  it('Telegram lỗi mạng -> vẫn trả 429 bình thường', async () => {
    fetchMock.mockRejectedValue(new Error('mất mạng'));
    const blocked = await tryLogin(loginApp(), 11);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
  });

  it('chưa cấu hình -> không gọi Telegram', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '';
    const blocked = await tryLogin(loginApp(), 11);
    expect(blocked.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('thử đổi mật khẩu quá nhiều lần -> nhắn 1 tin có id tài khoản', async () => {
  let passwordRateLimiter;
  jest.isolateModules(() => {
    ({ passwordRateLimiter } = require('../src/middleware/rateLimiter'));
  });
  const setUser = (req, _res, next) => {
    req.user = { id: 7 };
    next();
  };
  const mini = express().patch('/users/me/password', setUser, passwordRateLimiter, (_req, res) => res.status(400).end());

  for (let i = 0; i < 10; i += 1) await request(mini).patch('/users/me/password');
  expect(fetchMock).not.toHaveBeenCalled();
  for (let i = 0; i < 3; i += 1) await request(mini).patch('/users/me/password');
  expect(sentTexts()).toEqual([expect.stringContaining('Tài khoản: #7')]);
});

describe('cảnh báo Telegram về thanh toán', () => {
  beforeEach(resetDb);

  it.each(['vnpay-ipn', 'vnpay-return'])('%s sai chữ ký nhiều lần -> nhắn 1 tin', async (route) => {
    for (let i = 0; i < 3; i += 1) {
      await request(app).get(`/payments/${route}`).query({ vnp_TxnRef: `GIA${i}`, vnp_SecureHash: 'sai' });
    }
    expect(sentTexts()).toEqual([expect.stringContaining(`sai chữ ký (${route})`)]);
  });

  it('sai số tiền -> mỗi giao dịch 1 tin; số tiền đúng -> không nhắn', async () => {
    const driver = await registerUser();
    const res = await request(app)
      .post('/wallet/topup')
      .set('Authorization', `Bearer ${driver.accessToken}`)
      .send({ amount: 30000 });
    const { rows } = await pool.query('SELECT vnpay_txn_ref FROM payments WHERE id = $1', [res.body.data.paymentId]);
    const txnRef = rows[0].vnpay_txn_ref;

    expect((await simulateIpn(txnRef, { amount: 1000 })).body.RspCode).toBe('04');
    expect((await simulateIpn(txnRef, { amount: 1000 })).body.RspCode).toBe('04');
    expect(sentTexts()).toEqual([expect.stringContaining(txnRef)]);
    expect(sentTexts()[0]).toContain('Số tiền nhận: 1000đ');

    expect((await simulateIpn(txnRef, { amount: 30000 })).body.RspCode).toBe('00');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
