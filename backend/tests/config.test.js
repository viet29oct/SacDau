const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const rules = require('../src/config/rules');
const { createAdmin, resetDb } = require('./helpers');

// Bảng giá nằm trong DB, file test khác có thể đã thay -> nạp lại bảng mặc định
beforeEach(resetDb);
afterAll(() => pool.end());

describe('GET /config', () => {
  it('public, trả bảng giá và các mức đang dùng', async () => {
    const res = await request(app).get('/config');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      priceTiers: [
        { minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } },
        { minPowerKw: 22, prices: { offPeak: 3200, normal: 4200, peak: 6200 } },
        { minPowerKw: 60, prices: { offPeak: 3800, normal: 4800, peak: 6800 } },
        { minPowerKw: 120, prices: { offPeak: 4400, normal: 5400, peak: 7400 } },
      ],
      priceBands: [
        { band: 'offPeak', from: '00:00', to: '06:00', days: [0, 1, 2, 3, 4, 5, 6] },
        { band: 'peak', from: '17:30', to: '22:30', days: [1, 2, 3, 4, 5, 6] },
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

describe('PUT /price-tiers song song', () => {
  it('6 lần cùng lúc đều 200', async () => {
    const admin = await createAdmin();
    const tiers = [{ minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } }];
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app).put('/price-tiers').set('Authorization', `Bearer ${admin.accessToken}`).send(tiers),
      ),
    );
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200, 200]);
  });
});
