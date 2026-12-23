const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { createAdmin, createStationWithPort, registerUser, resetDb } = require('./helpers');

let admin;
let driver;
beforeAll(async () => {
  await resetDb();
  admin = await createAdmin();
  driver = await registerUser();
  await createStationWithPort();
});
afterAll(() => pool.end());

const BIG = '99999999999';
const send = (who, method, url, body) => {
  const req = request(app)[method](url);
  if (who) req.set('Authorization', `Bearer ${(who === 'admin' ? admin : driver).accessToken}`);
  return body === undefined ? req : req.send(body);
};
const expectError = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.body.success).toBe(false);
  expect(res.body.error.code).toBe(code);
};

test.each([
  ['get', `/stations/${BIG}`, 404, 'STATION_NOT_FOUND'],
  ['delete', `/stations/${BIG}`, 404, 'STATION_NOT_FOUND'],
  ['patch', `/stations/${BIG}`, 404, 'STATION_NOT_FOUND'],
  ['patch', `/ports/${BIG}`, 404, 'NOT_FOUND'],
  ['patch', `/ports/${BIG}/service`, 404, 'NOT_FOUND'],
  ['get', `/ports/by-code/ST01-${BIG}`, 404, 'NOT_FOUND'],
  ['patch', `/incidents/${BIG}/resolve`, 404, 'NOT_FOUND'],
  ['get', `/payments/${BIG}`, 404, 'PAYMENT_NOT_FOUND'],
  ['get', `/payments/${BIG}/checkout`, 404, 'PAYMENT_NOT_FOUND'],
  ['patch', `/users/${BIG}`, 400, 'VALIDATION_ERROR'],
  ['patch', `/users/${BIG}/status`, 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=21,105&near=21,105', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near[a]=1', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=91,105', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=21,181', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=21,105&radiusKm=-1', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=21,105&radiusKm=1e9', 400, 'VALIDATION_ERROR'],
  ['get', '/stations?near=21,105&radiusKm[a]=1', 400, 'VALIDATION_ERROR'],
  ['get', '/reports/revenue?from=2026-02-30T00:00:00Z', 400, 'VALIDATION_ERROR'],
  ['get', '/reports/revenue?from=300000-01-01', 400, 'VALIDATION_ERROR'],
  ['get', '/reports/revenue?to=1999-12-31', 400, 'VALIDATION_ERROR'],
  ['get', '/reports/usage?from[a]=1', 400, 'VALIDATION_ERROR'],
  ['get', '/reports/usage?from=2026-01-01Tabc', 400, 'VALIDATION_ERROR'],
  ['get', '/stations/%', 400, 'VALIDATION_ERROR'],
])('%s %s -> %i', async (method, url, status, code) => {
  expectError(await send('admin', method, url), status, code);
});

test('PATCH /bookings/:id quá lớn -> 404', async () => {
  expectError(await send('driver', 'patch', `/bookings/${BIG}/cancel`), 404, 'NOT_FOUND');
});

test.each([
  ['driver', '/bookings', { portId: 1e11 }, 'Cổng không hợp lệ'],
  ['driver', '/bookings', [], 'Dữ liệu không hợp lệ'],
  ['admin', '/stations', { name: 'a\u0000', code: 'X1', lat: 1, lng: 1 }, 'Dữ liệu có ký tự không hợp lệ'],
  ['admin', '/stations', { name: 'a', code: 'X1', lat: 1, lng: 1, ports: [{ maxPowerKw: 0.001 }] },
    'Công suất cổng phải lớn hơn 0 và không quá 360 kW'],
  ['admin', '/stations', { name: 'a', code: 'X1', lat: 1, lng: 1, ports: [{ maxPowerKw: 7.555 }] },
    'Công suất chỉ nhận tối đa 2 số lẻ'],
  ['admin', '/stations', { name: 'a', code: 'X1', lat: 91, lng: 1 }, 'Vĩ độ phải từ -90 đến 90'],
  ['admin', '/stations', { name: 'a', code: 'X1', lat: 1, lng: 1, portsCount: 51 }, 'Trạm phải có từ 1 đến 50 cổng'],
  ['admin', '/stations', { name: 'a', code: 'X1', lat: 1, lng: 1, partnerSharePercent: 51 },
    'Phần chia cho đối tác phải là số nguyên từ 0 đến 50%'],
  ['driver', '/wallet/topup', { amount: 1.5 }, 'Số tiền phải là số nguyên'],
  ['driver', '/sessions', { portCode: 'x' }, 'Mã cổng không đúng, ví dụ ST01-1'],
  ['driver', '/sessions', { portCode: 'ST01-1', amountLimit: 1 },
    'Số tiền phải là số nguyên từ 1.000đ đến 10.000.000đ'],
])('%s POST %s %j -> 400', async (who, url, body, message) => {
  const res = await send(who, 'post', url, body);
  expectError(res, 400, 'VALIDATION_ERROR');
  expect(res.body.error.message).toBe(message);
});

test('bảng giá có công suất 3 số lẻ -> 400', async () => {
  const res = await send('admin', 'put', '/price-tiers', [
    { minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } },
    { minPowerKw: 7.555, prices: { offPeak: 3200, normal: 4200, peak: 6200 } },
  ]);
  expectError(res, 400, 'VALIDATION_ERROR');
});

test.each([
  ['Content-Type', 'application/json; charset=abc'],
  ['Content-Encoding', 'abc'],
  ['Content-Encoding', 'gzip'],
])('header %s: %s -> 400', async (header, value) => {
  const res = await request(app)
    .post('/auth/login')
    .set('Content-Type', 'application/json')
    .set(header, value)
    .send('{"email":"a@b.co"}');
  expectError(res, 400, 'VALIDATION_ERROR');
});

test.each(['vnp_SecureHash=x&vnp_TxnRef[a]=1', 'vnp_SecureHash[a]=1', 'vnp_SecureHash=x&a=1&a=2', 'vnp_SecureHash=x&a%00=%00'])(
  'VNPay query lạ %s',
  async (qs) => {
    const ipn = await request(app).get(`/payments/vnpay-ipn?${qs}`);
    expect(ipn.status).toBe(200);
    expect(ipn.body.RspCode).toBe('97');
    const back = await request(app).get(`/payments/vnpay-return?${qs}`);
    expect(back.status).toBe(302);
    expect(back.headers.location).toContain('invalid_signature');
  },
);
