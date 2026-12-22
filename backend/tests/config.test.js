const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const rules = require('../src/config/rules');
const { resetDb } = require('./helpers');

// Bảng giá nằm trong DB, file test khác có thể đã thay -> nạp lại bảng mặc định
beforeEach(resetDb);
afterAll(() => pool.end());

describe('GET /config', () => {
  it('public, trả bảng giá và các mức đang dùng', async () => {
    const res = await request(app).get('/config');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      priceTiers: [
        { minPowerKw: 0, pricePerKwh: 3900 },
        { minPowerKw: 22, pricePerKwh: 4200 },
        { minPowerKw: 60, pricePerKwh: 4800 },
        { minPowerKw: 120, pricePerKwh: 5400 },
      ],
      minBalance: 20000,
      defaultAmountLimit: 100000,
      idleGraceMinutes: 15,
      idleFeePerMin: 1000,
      idleFeeCap: 100000,
      holdMinutes: 30,
    });
  });
});
