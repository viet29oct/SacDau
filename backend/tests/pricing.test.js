const pool = require('../src/db');
const { AppError } = require('../src/utils/http');
const { listTiers, priceForPower, maxEnergyFor, validateTiers, replaceTiers } = require('../src/services/pricing');
const { resetDb } = require('./helpers');

beforeEach(resetDb);
afterAll(() => pool.end());

test('bảng giá mặc định có 4 bậc', async () => {
  expect(await listTiers(pool)).toEqual([
    { minPowerKw: 0, pricePerKwh: 3900 },
    { minPowerKw: 22, pricePerKwh: 4200 },
    { minPowerKw: 60, pricePerKwh: 4800 },
    { minPowerKw: 120, pricePerKwh: 5400 },
  ]);
});

test('giá theo công suất cổng ở các mốc 22/60/120 kW', async () => {
  const cases = [
    [7.4, 3900],
    [21.99, 3900],
    [22, 4200],
    [59.9, 4200],
    [60, 4800],
    [119, 4800],
    [120, 5400],
    [350, 5400],
  ];
  for (const [kw, price] of cases) {
    expect(await priceForPower(pool, kw)).toBe(price);
  }
});

test('maxEnergyFor làm tròn xuống 3 số lẻ', () => {
  expect(maxEnergyFor(30000, 4200)).toBe(7.142);
  expect(maxEnergyFor(100000, 3900)).toBe(25.641);
  expect(maxEnergyFor(2000, 4200)).toBe(0.476);
  expect(maxEnergyFor(1000, 5400)).toBe(0.185);
});

test('validateTiers từ chối bảng thiếu bậc 0, trùng bậc, giá lẻ', () => {
  const bad = [
    [{ minPowerKw: 22, pricePerKwh: 4200 }],
    [
      { minPowerKw: 0, pricePerKwh: 3900 },
      { minPowerKw: 0, pricePerKwh: 4200 },
    ],
    [{ minPowerKw: 0, pricePerKwh: 3900.5 }],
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
  await replaceTiers(pool, [
    { minPowerKw: 60, pricePerKwh: 5000 },
    { minPowerKw: 0, pricePerKwh: 3000 },
  ]);
  expect(await listTiers(pool)).toEqual([
    { minPowerKw: 0, pricePerKwh: 3000 },
    { minPowerKw: 60, pricePerKwh: 5000 },
  ]);
});

test('bảng giá chỉ còn 1 bậc thì mọi công suất cùng giá', async () => {
  await replaceTiers(pool, [{ minPowerKw: 0, pricePerKwh: 3000 }]);
  for (const kw of [7.4, 22, 60, 350]) {
    expect(await priceForPower(pool, kw)).toBe(3000);
  }
});
