// Số liệu minh hoạ cho landing (quảng cáo), cố định trên FE theo thống nhất với nhóm trưởng.
// Không đọc từ backend. Bậc giá theo bảng price_tiers mặc định, ví/phí theo backend/src/config/rules.js.
export const FARE = {
  tiers: [[0, 2900, 5900], [22, 3200, 6200], [60, 3800, 6800], [120, 4400, 7400]], // kW, giá thấp điểm, giá cao điểm
  refKw: 22, // biểu đồ tiền điện minh hoạ cho cổng 22 kW, giờ bình thường
  refPrice: 4200,
  minBalance: 20000,
  plugWaitMin: 2,
  idlePerMin: 1000,
  idleCap: 100000,
  graceMin: 15,
};

export const KPIS = [
  { key: 'stations', label: 'Trạm trong mạng lưới', value: 12, bars: [3, 4, 4, 6, 7, 9, 12] },
  { key: 'charging', label: 'Cổng đang sạc', value: 31, bars: [12, 18, 9, 22, 27, 19, 31] },
  { key: 'sessions', label: 'Phiên sạc hôm nay', value: 148, bars: [40, 62, 88, 71, 120, 96, 148] },
  { key: 'free', label: 'Cổng còn trống', value: 19, bars: [22, 14, 25, 17, 11, 20, 19] },
];

// p: trạng thái từng cổng: f = trống, c = đang sạc, d = bảo trì
export const DEMO_STATIONS = [
  { id: 'cg', name: 'Trạm Cầu Giấy', area: 'Cầu Giấy', lat: 21.0333, lng: 105.7942, kw: 22, p: 'fcfcf' },
  { id: 'hk', name: 'Trạm Hồ Gươm', area: 'Hoàn Kiếm', lat: 21.0285, lng: 105.8522, kw: 11, p: 'ccfc' },
  { id: 'td', name: 'Trạm Times City', area: 'Hai Bà Trưng', lat: 20.9951, lng: 105.8681, kw: 22, p: 'ffcfccf' },
  { id: 'lb', name: 'Trạm Long Biên', area: 'Long Biên', lat: 21.0466, lng: 105.8885, kw: 11, p: 'cccd' },
  { id: 'mt', name: 'Trạm Mỹ Đình', area: 'Nam Từ Liêm', lat: 21.0206, lng: 105.7638, kw: 22, p: 'fffcd' },
  { id: 'tx', name: 'Trạm Thanh Xuân', area: 'Thanh Xuân', lat: 20.9937, lng: 105.8079, kw: 7, p: 'cccc' },
  { id: 'th', name: 'Trạm Tây Hồ', area: 'Tây Hồ', lat: 21.0703, lng: 105.8188, kw: 11, p: 'fcf' },
];

export const freeOf = (s) => [...s.p].filter((x) => x === 'f').length;
export const fmtVnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
