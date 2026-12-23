const { AppError } = require('../utils/http');
const rules = require('../config/rules');
const { BANDS, bandAt, nextBandChange } = require('./priceBands');

// Bậc giá của cổng = bậc cao nhất có min_power_kw <= công suất cổng. Dùng trong SELECT có alias p cho ports.
const PORT_PRICES_SQL = `(
  SELECT json_build_object('offPeak', pt.off_peak_price, 'normal', pt.price_per_kwh, 'peak', pt.peak_price)
  FROM price_tiers pt WHERE pt.min_power_kw <= p.max_power_kw ORDER BY pt.min_power_kw DESC LIMIT 1)`;

// Object PriceTier chuẩn theo docs/contracts.md
const toPriceTier = (row) => ({
  minPowerKw: Number(row.min_power_kw),
  prices: { offPeak: row.off_peak_price, normal: row.price_per_kwh, peak: row.peak_price },
});

const listTiers = async (client) => {
  const { rows } = await client.query('SELECT * FROM price_tiers ORDER BY min_power_kw');
  return rows.map(toPriceTier);
};

const pricesForPower = async (client, maxPowerKw) => {
  const { rows } = await client.query(
    'SELECT * FROM price_tiers WHERE min_power_kw <= $1 ORDER BY min_power_kw DESC LIMIT 1',
    [maxPowerKw],
  );
  return toPriceTier(rows[0]).prices;
};

const currentPrice = (prices, now = new Date()) => {
  const next = nextBandChange(now);
  return { pricePerKwh: prices[bandAt(now)], nextPrice: { pricePerKwh: prices[next.band], from: next.at } };
};

// Làm tròn xuống để điện năng tối đa không bao giờ quy ra tiền vượt số tiền tài xế chọn.
const maxEnergyFor = (amountVnd, unitPrice) => Math.floor((amountVnd * 1000) / unitPrice) / 1000;

const invalid = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, details);

const validateTiers = (tiers) => {
  if (!Array.isArray(tiers) || tiers.length === 0 || tiers.length > 10) {
    throw invalid('Bảng giá phải có từ 1 đến 10 bậc');
  }
  for (const tier of tiers) {
    const kw = tier?.minPowerKw;
    if (typeof kw !== 'number' || !Number.isFinite(kw) || kw < 0 || kw > 360) {
      throw invalid('Công suất bậc phải từ 0 đến 360 kW');
    }
    if (Math.round(kw * 100) / 100 !== kw) throw invalid('Công suất chỉ nhận tối đa 2 số lẻ');
    for (const band of BANDS) {
      const price = tier.prices?.[band];
      if (!Number.isInteger(price) || price < 1 || price > 100000) {
        throw invalid('Mỗi bậc cần đủ 3 giá theo khung giờ, là số nguyên từ 1 đến 100.000đ');
      }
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

// 2 admin sửa giá, % chia hay công suất cùng lúc không được cùng lọt qua kiểm tra giá sàn
const lockPriceFloor = (client) => client.query("SELECT pg_advisory_xact_lock(hashtext('sacdau_price_floor'))");

const replaceTiers = async (client, tiers) => {
  const sorted = validateTiers(tiers);
  // Khoá trước DELETE: 2 lần thay bảng chạy song song thì lần sau chèn trùng bậc của lần trước
  await lockPriceFloor(client);
  await client.query('DELETE FROM price_tiers');
  for (const { minPowerKw, prices } of sorted) {
    await client.query(
      'INSERT INTO price_tiers (min_power_kw, off_peak_price, price_per_kwh, peak_price) VALUES ($1, $2, $3, $4)',
      [minPowerKw, prices.offPeak, prices.normal, prices.peak],
    );
  }
  return listTiers(client);
};

// Giá bán thấp nhất để sau khi chia cho đối tác vẫn đủ trả tiền điện. Tính bằng số nguyên vì
// 1620 * 1.1 ra số lẻ thừa, làm tròn lên sẽ lệch 1đ.
const floorPrice = (band, sharePercent) =>
  Math.ceil((rules.ELECTRICITY_COST[band] * (100 + rules.ELECTRICITY_VAT_PERCENT)) / (100 - sharePercent));

const BAND_LABELS = { offPeak: 'giờ thấp điểm', normal: 'giờ bình thường', peak: 'giờ cao điểm' };
const money = (value) => `${value.toLocaleString('vi-VN')}đ`;

// Gọi cuối transaction vừa đổi giá, % chia, trạm hoặc công suất cổng: có cổng nào bán dưới giá sàn thì
// ném lỗi để huỷ cả transaction.
const assertNoLoss = async (client) => {
  await lockPriceFloor(client);

  for (const { minPowerKw, prices } of await listTiers(client)) {
    for (const band of BANDS) {
      const minPrice = floorPrice(band, 0);
      if (prices[band] < minPrice) {
        throw invalid(
          `Bậc từ ${minPowerKw} kW, ${BAND_LABELS[band]}: giá ${money(prices[band])} thấp hơn giá vốn điện, tối thiểu ${money(minPrice)}`,
          { stationName: null, band, minPrice },
        );
      }
    }
  }

  const { rows } = await client.query(
    `SELECT s.name, s.partner_share_percent, p.port_number, ${PORT_PRICES_SQL} AS prices
     FROM ports p JOIN stations s ON s.id = p.station_id
     WHERE s.is_active
     ORDER BY s.id, p.port_number`,
  );
  for (const row of rows) {
    for (const band of BANDS) {
      const minPrice = floorPrice(band, row.partner_share_percent);
      if (row.prices[band] < minPrice) {
        throw invalid(
          `${row.name}, cổng ${row.port_number}, ${BAND_LABELS[band]}: chia ${row.partner_share_percent}% thì giá phải từ ${money(minPrice)}, đang là ${money(row.prices[band])}`,
          { stationName: row.name, band, minPrice },
        );
      }
    }
  }
};

module.exports = {
  PORT_PRICES_SQL,
  listTiers,
  pricesForPower,
  currentPrice,
  maxEnergyFor,
  validateTiers,
  replaceTiers,
  floorPrice,
  assertNoLoss,
};
