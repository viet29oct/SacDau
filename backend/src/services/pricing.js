const { AppError } = require('../utils/http');

// Giá 1 kWh của cổng = bậc cao nhất có min_power_kw <= công suất cổng. Dùng trong SELECT có alias p cho ports.
const PORT_PRICE_SQL =
  '(SELECT pt.price_per_kwh FROM price_tiers pt WHERE pt.min_power_kw <= p.max_power_kw ORDER BY pt.min_power_kw DESC LIMIT 1)';

// Object PriceTier chuẩn theo docs/contracts.md
const toPriceTier = (row) => ({
  minPowerKw: Number(row.min_power_kw),
  pricePerKwh: Number(row.price_per_kwh),
});

const listTiers = async (client) => {
  const { rows } = await client.query('SELECT * FROM price_tiers ORDER BY min_power_kw');
  return rows.map(toPriceTier);
};

const priceForPower = async (client, maxPowerKw) => {
  const { rows } = await client.query(
    'SELECT price_per_kwh FROM price_tiers WHERE min_power_kw <= $1 ORDER BY min_power_kw DESC LIMIT 1',
    [maxPowerKw],
  );
  return Number(rows[0].price_per_kwh);
};

// Làm tròn xuống để điện năng tối đa không bao giờ quy ra tiền vượt số tiền tài xế chọn.
const maxEnergyFor = (amountVnd, unitPrice) => Math.floor((amountVnd / unitPrice) * 1000) / 1000;

const invalid = (message) => new AppError(400, 'VALIDATION_ERROR', message);

const validateTiers = (tiers) => {
  if (!Array.isArray(tiers) || tiers.length === 0 || tiers.length > 10) {
    throw invalid('Bảng giá phải có từ 1 đến 10 bậc');
  }
  for (const tier of tiers) {
    const kw = tier?.minPowerKw;
    if (typeof kw !== 'number' || !Number.isFinite(kw) || kw < 0 || kw > 360) {
      throw invalid('Công suất bậc phải từ 0 đến 360 kW');
    }
    const price = tier.pricePerKwh;
    if (!Number.isInteger(price) || price < 1 || price > 100000) {
      throw invalid('Giá mỗi kWh phải là số nguyên từ 1 đến 100.000đ');
    }
  }
  const sorted = [...tiers].sort((a, b) => a.minPowerKw - b.minPowerKw);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].minPowerKw === sorted[i - 1].minPowerKw) throw invalid('Hai bậc trùng công suất');
  }
  // Thiếu bậc 0 thì cổng công suất nhỏ không có giá
  if (sorted[0].minPowerKw !== 0) throw invalid('Phải có bậc bắt đầu từ 0 kW');
  return sorted;
};

const replaceTiers = async (client, tiers) => {
  const sorted = validateTiers(tiers);
  await client.query('DELETE FROM price_tiers');
  for (const tier of sorted) {
    await client.query('INSERT INTO price_tiers (min_power_kw, price_per_kwh) VALUES ($1, $2)', [
      tier.minPowerKw,
      tier.pricePerKwh,
    ]);
  }
  return listTiers(client);
};

module.exports = {
  PORT_PRICE_SQL,
  toPriceTier,
  listTiers,
  priceForPower,
  maxEnergyFor,
  validateTiers,
  replaceTiers,
};
