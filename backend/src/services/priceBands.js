const rules = require('../config/rules');

// Khung giá theo giờ Việt Nam (docs/LUONG_NGHIEP_VU.md mục 3)

const { MINUTE_MS, PRICE_BANDS, SERVICE_TZ_OFFSET_MINUTES } = rules;
const DAY_MINUTES = 24 * 60;
const BANDS = ['offPeak', 'normal', 'peak'];

// Mọi thời điểm giá có thể đổi, tính bằng phút trong ngày
const EDGES = [...new Set(PRICE_BANDS.flatMap(({ from, to }) => [from, to]).concat(DAY_MINUTES))].sort((a, b) => a - b);

const vnClock = (date) => {
  const local = new Date(date.getTime() + SERVICE_TZ_OFFSET_MINUTES * MINUTE_MS);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return {
    day: local.getUTCDay(),
    minute: (local.getTime() - midnight) / MINUTE_MS,
    midnight: midnight - SERVICE_TZ_OFFSET_MINUTES * MINUTE_MS,
  };
};

const bandAt = (date) => {
  const { day, minute } = vnClock(date);
  return PRICE_BANDS.find((b) => b.days.includes(day) && minute >= b.from && minute < b.to)?.band ?? 'normal';
};

const nextEdge = (date) => {
  const { minute, midnight } = vnClock(date);
  return new Date(midnight + EDGES.find((edge) => edge > minute) * MINUTE_MS);
};

// Lần đổi giá kế tiếp. Có mốc không đổi khung (17h30 Chủ nhật) nên phải đi tiếp.
const nextBandChange = (date) => {
  const current = bandAt(date);
  let at = nextEdge(date);
  while (bandAt(at) === current) at = nextEdge(at);
  return { band: bandAt(at), at };
};

// Tỉ lệ thời gian mỗi khung trong đoạn [from, to), tổng bằng 1
const bandShares = (from, to) => {
  const shares = { offPeak: 0, normal: 0, peak: 0 };
  const total = to.getTime() - from.getTime();
  if (total <= 0) return { ...shares, [bandAt(to)]: 1 };
  for (let start = from; start < to; ) {
    const edge = nextEdge(start);
    const end = edge < to ? edge : to;
    shares[bandAt(start)] += (end.getTime() - start.getTime()) / total;
    start = end;
  }
  return shares;
};

const clockText = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

// PriceBand theo docs/contracts.md
const listBands = () =>
  PRICE_BANDS.map(({ band, from, to, days }) => ({ band, from: clockText(from), to: clockText(to), days }));

module.exports = { BANDS, bandAt, nextBandChange, bandShares, listBands };
