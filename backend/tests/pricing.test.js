const pool = require('../src/db');
const { AppError } = require('../src/utils/http');
const { BANDS, bandAt, bandShares, nextBandChange } = require('../src/services/priceBands');
const {
  currentPrice, floorPrice, listTiers, maxEnergyFor, pricesForPower, replaceTiers, validateTiers,
} = require('../src/services/pricing');
const { addEnergy, energyCostOf } = require('../src/services/sessionBilling');
const { resetDb } = require('./helpers');

beforeEach(resetDb);
afterAll(async () => {
  await resetDb();
  await pool.end();
});

const tier = (minPowerKw, offPeak, normal, peak) => ({ minPowerKw, prices: { offPeak, normal, peak } });
// 23/12/2026 là thứ 4, 26 là thứ 7, 27 là Chủ nhật
const vn = (day, time) => new Date(`2026-12-${day}T${time}+07:00`);

describe('Bảng giá', () => {
  test('mặc định có 4 bậc, mỗi bậc 3 giá', async () => {
    expect(await listTiers(pool)).toEqual([
      tier(0, 2900, 3900, 5900),
      tier(22, 3200, 4200, 6200),
      tier(60, 3800, 4800, 6800),
      tier(120, 4400, 5400, 7400),
    ]);
  });

  test('giá theo công suất cổng ở các mốc 22/60/120 kW', async () => {
    const cases = [[7.4, 3900], [21.99, 3900], [22, 4200], [59.9, 4200], [60, 4800], [119, 4800], [120, 5400], [350, 5400]];
    for (const [kw, normal] of cases) {
      expect(await pricesForPower(pool, kw)).toEqual({ offPeak: normal - 1000, normal, peak: normal + 2000 });
    }
  });

  test('maxEnergyFor làm tròn xuống 3 số lẻ', () => {
    expect(maxEnergyFor(30000, 4200)).toBe(7.142);
    expect(maxEnergyFor(100000, 3900)).toBe(25.641);
    expect(maxEnergyFor(2000, 4200)).toBe(0.476);
    expect(maxEnergyFor(1000, 5400)).toBe(0.185);
    expect(maxEnergyFor(4221, 4200)).toBe(1.005);
  });

  test('validateTiers từ chối bảng thiếu bậc 0, trùng bậc, giá lẻ, thiếu 1 khung', () => {
    const bad = [
      [tier(22, 3200, 4200, 6200)],
      [tier(0, 2900, 3900, 5900), tier(0, 3200, 4200, 6200)],
      [tier(0, 2900, 3900.5, 5900)],
      [{ minPowerKw: 0, prices: { offPeak: 2900, normal: 3900 } }],
      [{ minPowerKw: 0, pricePerKwh: 3900 }],
    ];
    for (const tiers of bad) {
      let error;
      try {
        validateTiers(tiers);
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(AppError);
      expect(error.code).toBe('VALIDATION_ERROR');
    }
  });

  test('replaceTiers thay cả bảng và sắp xếp', async () => {
    await replaceTiers(pool, [tier(60, 4000, 5000, 7000), tier(0, 2000, 3000, 5000)]);
    expect(await listTiers(pool)).toEqual([tier(0, 2000, 3000, 5000), tier(60, 4000, 5000, 7000)]);
    expect((await pricesForPower(pool, 22)).normal).toBe(3000);
  });
});

describe('Khung giờ', () => {
  test.each([
    [23, '00:00:00', 'offPeak'],
    [23, '05:59:59', 'offPeak'],
    [23, '06:00:00', 'normal'],
    [23, '17:29:59', 'normal'],
    [23, '17:30:00', 'peak'],
    [23, '22:29:59', 'peak'],
    [23, '22:30:00', 'normal'],
    [23, '23:59:59', 'normal'],
    [26, '18:00:00', 'peak'],
    [27, '03:00:00', 'offPeak'],
    [27, '18:00:00', 'normal'],
    [28, '00:00:00', 'offPeak'],
  ])('ngày %i lúc %s -> %s', (day, time, band) => {
    expect(bandAt(vn(day, time))).toBe(band);
  });

  test('lần đổi giá kế tiếp; Chủ nhật bỏ qua mốc 17:30', () => {
    expect(nextBandChange(vn(23, '12:00:00'))).toEqual({ band: 'peak', at: vn(23, '17:30:00') });
    expect(nextBandChange(vn(23, '17:30:00'))).toEqual({ band: 'normal', at: vn(23, '22:30:00') });
    expect(nextBandChange(vn(26, '23:00:00'))).toEqual({ band: 'offPeak', at: vn(27, '00:00:00') });
    expect(nextBandChange(vn(27, '12:00:00'))).toEqual({ band: 'offPeak', at: vn(28, '00:00:00') });
    expect(currentPrice({ offPeak: 1, normal: 2, peak: 3 }, vn(23, '12:00:00'))).toEqual({
      pricePerKwh: 2,
      nextPrice: { pricePerKwh: 3, from: vn(23, '17:30:00') },
    });
  });

  test('chia thời gian theo khung', () => {
    expect(bandShares(vn(23, '17:20:00'), vn(23, '18:10:00'))).toEqual({ offPeak: 0, normal: 0.2, peak: 0.8 });
    const wholeDay = bandShares(vn(23, '00:00:00'), vn(24, '00:00:00'));
    expect(wholeDay.offPeak).toBeCloseTo(6 / 24);
    expect(wholeDay.peak).toBeCloseTo(5 / 24);
    expect(wholeDay.normal).toBeCloseTo(13 / 24);
    expect(bandShares(vn(23, '18:00:00'), vn(23, '18:00:00'))).toEqual({ offPeak: 0, normal: 0, peak: 1 });
  });
});

describe('Không lỗ tiền điện', () => {
  const COST = { offPeak: 1620 * 1.1, normal: 2700 * 1.1, peak: 4212 * 1.1 };

  test('giá sàn khi chia 18%', () => {
    expect(BANDS.map((band) => floorPrice(band, 18))).toEqual([2174, 3622, 5651]);
  });

  test('bán đúng giá sàn, mọi khung và mọi mức chia: phần công ty luôn đủ trả tiền điện, thấp hơn 1đ thì thiếu', () => {
    for (const band of BANDS) {
      for (let percent = 0; percent <= 50; percent += 1) {
        const price = floorPrice(band, percent);
        expect(price * (100 - percent)).toBeGreaterThanOrEqual(COST[band] * 100 - 1e-6);
        expect((price - 1) * (100 - percent)).toBeLessThan(COST[band] * 100);
      }
    }
  });
});

describe('addEnergy', () => {
  const session = (fields) => ({
    energy_kwh: '0', off_peak_kwh: '0', normal_kwh: '0', peak_kwh: '0',
    off_peak_price: 3200, normal_price: 4200, peak_price: 6200,
    amount_limit: 42000, max_energy_kwh: '10', ...fields,
  });

  test('đúng số tiền chẵn: 42.000đ ra đủ 10 kWh dù cộng dồn nhiều bản tin lẻ', () => {
    let row = session();
    for (let i = 0; i < 100; i += 1) {
      const e = addEnergy(row, { deltaKwh: 0.1, from: vn(23, '12:00:00'), to: vn(23, '12:01:00') });
      row = { ...row, energy_kwh: e.energyKwh, normal_kwh: e.normalKwh };
      expect(e.unbilledKwh).toBe(0);
    }
    expect([row.energy_kwh, energyCostOf(row)]).toEqual([10, 42000]);
  });

  test('mọi cách chia khung: không quá số tiền, không mất kWh nào', () => {
    for (let limit = 1000; limit <= 60000; limit += 777) {
      for (const [from, to] of [['17:01:07', '18:13:41'], ['21:59:59', '23:10:03'], ['05:10:01', '06:00:02']]) {
        const e = addEnergy(session({ amount_limit: limit, max_energy_kwh: '30' }), {
          deltaKwh: 12.345, from: vn(23, from), to: vn(23, to),
        });
        const billed = { ...session(), off_peak_kwh: e.offPeakKwh, normal_kwh: e.normalKwh, peak_kwh: e.peakKwh };
        expect(energyCostOf(billed)).toBeLessThanOrEqual(limit);
        expect(e.offPeakKwh + e.normalKwh + e.peakKwh).toBeCloseTo(e.energyKwh, 6);
        expect(e.energyKwh + e.unbilledKwh).toBeCloseTo(12.345, 6);
      }
    }
  });
});
