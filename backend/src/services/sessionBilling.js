const rules = require('../config/rules');
const { BANDS, bandAt, bandShares } = require('./priceBands');

// Điện và tiền của 1 phiên, tách theo khung giá (docs/LUONG_NGHIEP_VU.md mục 3, 5).
// Tính bằng Wh và phần nghìn đồng (số nguyên) để không lệch 1 Wh vì số thực.

const COLUMNS = { offPeak: 'off_peak', normal: 'normal', peak: 'peak' };
const toWh = (kwh) => Math.round(Number(kwh ?? 0) * 1000);
const priceOf = (session, band) => Number(session[`${COLUMNS[band]}_price`] ?? 0);
const whOf = (session, band) => toWh(session[`${COLUMNS[band]}_kwh`]);
const spentOf = (session) => BANDS.reduce((sum, band) => sum + whOf(session, band) * priceOf(session, band), 0);

// Số Wh còn được tính tiền, nếu điện chảy theo tỉ lệ khung đã cho
const billableWh = (session, shares) => {
  const maxWh = session.max_energy_kwh == null ? Infinity : toWh(session.max_energy_kwh) - toWh(session.energy_kwh);
  if (session.amount_limit == null) return Math.max(maxWh, 0);
  const averagePrice = BANDS.reduce((sum, band) => sum + shares[band] * priceOf(session, band), 0);
  const moneyLeft = Number(session.amount_limit) * 1000 - spentOf(session);
  const paidWh = averagePrice > 0 ? Math.floor(moneyLeft / averagePrice) : Infinity;
  return Math.max(Math.min(maxWh, paidWh), 0);
};

const isLimitReached = (session, now) => billableWh(session, { offPeak: 0, normal: 0, peak: 0, [bandAt(now)]: 1 }) === 0;

const maxBillableKwh = (session, from, to) =>
  (toWh(session.energy_kwh) + billableWh(session, bandShares(from, to))) / 1000;

// Cộng điện chạy trong đoạn [from, to] vào phiên, chia khung theo thời gian. Vượt số tiền hoặc số kWh
// của phiên thì phần dư không tính tiền. Trả các cột mới; người gọi ghi xuống DB.
const addEnergy = (session, { deltaKwh, from, to }) => {
  const shares = bandShares(from, to);
  const deltaWh = toWh(deltaKwh);
  const wh = Math.min(deltaWh, billableWh(session, shares));

  // Khung đắt làm tròn xuống, phần lẻ dồn vào khung rẻ nhất: tổng tiền không vượt số khách chọn
  const used = BANDS.filter((band) => shares[band] > 0).sort((a, b) => priceOf(session, b) - priceOf(session, a));
  const added = { offPeak: 0, normal: 0, peak: 0 };
  let left = wh;
  used.forEach((band, i) => {
    added[band] = i === used.length - 1 ? left : Math.floor(wh * shares[band]);
    left -= added[band];
  });
  return {
    energyKwh: (toWh(session.energy_kwh) + wh) / 1000,
    offPeakKwh: (whOf(session, 'offPeak') + added.offPeak) / 1000,
    normalKwh: (whOf(session, 'normal') + added.normal) / 1000,
    peakKwh: (whOf(session, 'peak') + added.peak) / 1000,
    unbilledKwh: (deltaWh - wh) / 1000,
  };
};

// Mạch mất mạng quá 10 phút thì tự ngắt, nên điện chỉ chạy trong 10 phút đầu dù tới lâu sau mới biết
const offlineCutoff = (lostSince, now) =>
  new Date(Math.min(now.getTime(), lostSince.getTime() + rules.DEVICE_OFFLINE_CUTOFF_MINUTES * rules.MINUTE_MS));

const saveEnergy = async (client, sessionId, energy, now) => {
  const { rows } = await client.query(
    `UPDATE charging_sessions
     SET energy_kwh = $2, off_peak_kwh = $3, normal_kwh = $4, peak_kwh = $5, unbilled_energy_kwh = unbilled_energy_kwh + $6,
         energy_at = $7
     WHERE id = $1 RETURNING *`,
    [sessionId, energy.energyKwh, energy.offPeakKwh, energy.normalKwh, energy.peakKwh, energy.unbilledKwh, now],
  );
  return rows[0];
};

const energyCostOf = (session) => Math.round(spentOf(session) / 1000);

// ChargingSession.energyBands. Phần lẻ do làm tròn dồn vào khung cuối để cộng lại đúng bằng tổng tiền.
const energyBandsOf = (session, totalCost = energyCostOf(session)) => {
  const used = BANDS.filter((band) => whOf(session, band) > 0);
  let left = totalCost;
  return used.map((band, i) => {
    const wh = whOf(session, band);
    const cost = i === used.length - 1 ? left : Math.round((wh * priceOf(session, band)) / 1000);
    left -= cost;
    return { band, pricePerKwh: priceOf(session, band), energyKwh: wh / 1000, cost };
  });
};

const pricesOf = (session) =>
  session.normal_price == null
    ? null
    : { offPeak: session.off_peak_price, normal: session.normal_price, peak: session.peak_price };

module.exports = {
  addEnergy,
  offlineCutoff,
  saveEnergy,
  isLimitReached,
  maxBillableKwh,
  energyCostOf,
  energyBandsOf,
  pricesOf,
};
