const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const rules = require('../src/config/rules');

afterAll(() => pool.end());

describe('GET /config', () => {
  it('public, trả giá và giờ phục vụ đang dùng', async () => {
    const res = await request(app).get('/config');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      unitPricePerKwh: rules.UNIT_PRICE_PER_KWH,
      bookingDepositVnd: rules.BOOKING_DEPOSIT_VND,
      idleFeePerMin: rules.IDLE_FEE_PER_MIN,
      idleFeeCap: rules.IDLE_FEE_CAP,
      serviceOpenHour: rules.SERVICE_OPEN_HOUR,
      serviceCloseHour: rules.SERVICE_CLOSE_HOUR,
    });
  });
});
