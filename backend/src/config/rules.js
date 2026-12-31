// Toàn bộ hằng số nghiệp vụ ở 1 chỗ — đặc tả ở docs/LUONG_NGHIEP_VU.md.
// Giá trị tiền đọc được từ env (có mặc định); các mốc thời gian còn lại cố định
// theo đặc tả, muốn đổi thì sửa ở đây + cập nhật tài liệu.

const fromEnv = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};

const MINUTE_MS = 60 * 1000;

module.exports = {
  MINUTE_MS,

  // Tiền (VNĐ)
  IDLE_FEE_PER_MIN: fromEnv('IDLE_FEE_PER_MIN', 1000),
  IDLE_FEE_CAP: fromEnv('IDLE_FEE_CAP', 100000),

  SERVICE_TZ_OFFSET_MINUTES: 7 * 60, // giờ Việt Nam, để lọc báo cáo theo ngày và tính khung giá

  // Khung giá theo giờ Việt Nam (phút trong ngày, days: 0 = Chủ nhật). Giờ còn lại là khung bình thường.
  // Bám khung giờ cao/thấp điểm của giá điện để giá bán không thấp hơn giá mua.
  PRICE_BANDS: [
    { band: 'offPeak', from: 0, to: 6 * 60, days: [0, 1, 2, 3, 4, 5, 6] },
    { band: 'peak', from: 17 * 60 + 30, to: 22 * 60 + 30, days: [1, 2, 3, 4, 5, 6] },
  ],
  // Giá điện hạ áp cho trạm sạc theo QĐ 2892/QĐ-BCT mục 3.2.2 (đồng/kWh, chưa VAT), đối chiếu ở trang Điện lực Đồng Nai
  ELECTRICITY_COST: { offPeak: 1620, normal: 2700, peak: 4212 },
  ELECTRICITY_VAT_PERCENT: 10, // đang giảm còn 8%, dự kiến về 10% từ 01/01/2027

  // Giữ trụ
  HOLD_MINUTES: 30,
  MAX_UNUSED_HOLD_MINUTES_24H: 90, // tổng số phút giữ mà không sạc

  // Chia cho đối tác mặt bằng (% tiền điện của phiên)
  DEFAULT_PARTNER_SHARE_PERCENT: 18,
  MAX_PARTNER_SHARE_PERCENT: 50,

  // Phiên sạc / thiết bị
  ENERGY_TOLERANCE_KWH: 0.05, // sai số làm tròn khi kiểm tra điện năng tăng vô lý
  ENERGY_LATE_SECONDS: 10, // bản tin có thể tới trễ, contracts.md cho nhịp gửi tới 10 giây
  DEVICE_CLOCK_SKEW_MINUTES: 5,
  IDLE_POWER_KW: 0.1, // công suất <= mức này coi như xe đã đầy
  IDLE_DETECT_MINUTES: 5, // công suất thấp liên tục 5' -> báo xe đầy
  IDLE_GRACE_MINUTES: 15, // sau khi báo, ân hạn 15' rồi mới tính phí chiếm chỗ

  // Sự cố theo điều kiện vận hành (mở khi chạm ngưỡng, phục hồi khi xuống dưới ngưỡng - độ trễ)
  OVERHEAT_WARN_C: 60, // thiết bị tự báo fault ở 80°C, backend cảnh báo sớm hơn
  HIGH_HUMIDITY_PCT: 85,
  CONDITION_HYSTERESIS: 5, // tránh mở/đóng liên tục khi giá trị dao động quanh ngưỡng
  POWER_SWING_KW: 3, // 2 bản tin liền nhau lệch >= 3 kW là 1 bước; các bước cùng chiều liên tiếp gộp thành 1 lần nhảy
  POWER_SWING_COUNT: 3, // >= 3 lần nhảy trong cửa sổ -> công suất không ổn định
  POWER_SWING_WINDOW_SECONDS: 60,

  // Watchdog
  OFFLINE_AFTER_SECONDS: 60,
  WATCHDOG_GRACE_SECONDS: 90,
  WATCHDOG_INTERVAL_SECONDS: 30,

  // Ví và luồng sạc 2 chiều (bản 20/12/2026)
  MIN_BALANCE_VND: fromEnv('MIN_BALANCE_VND', 20000), // dưới mức này không bắt đầu sạc được
  DEFAULT_AMOUNT_LIMIT_VND: fromEnv('DEFAULT_AMOUNT_LIMIT_VND', 100000), // tài xế không chọn số tiền
  MIN_AMOUNT_LIMIT_VND: 1000,
  TOPUP_MIN_VND: 20000,
  TOPUP_MAX_PER_TX_VND: 5000000,
  WALLET_MAX_BALANCE_VND: 10000000, // trần số dư sau khi nạp, kiểm lúc tạo giao dịch
  DEFAULT_PORT_POWER_KW: 22,
  MAX_DEVICE_POWER_KW: 360, // trần powerKw mạch gửi lên (contract mục 1.1)
  POWER_SWING_RATIO: 0.15, // bước công suất = max(POWER_SWING_KW, 15% công suất cổng)
  COMMAND_TIMEOUT_SECONDS: 10, // lệnh không có ack/status khớp sau 10s -> hết hạn
  COMMAND_SCAN_SECONDS: 2,
  START_STALE_SECONDS: 150, // phiên starting quá 120s chờ cắm + 30s dư mà mạch im -> huỷ
  LOST_SIGNAL_CLOSE_MINUTES: 30,
  DEVICE_OFFLINE_CUTOFF_MINUTES: 10, // mạch mất broker quá mức này thì tự ngắt điện (contracts.md mục 1)

  // Thanh toán
  PAYMENT_EXPIRE_MINUTES: 15,
  // Đối soát querydr, tính từ lúc giao dịch nạp hết hạn
  TOPUP_UNFINISHED_MINUTES: 10, // VNPay vẫn báo chưa trả xong sau mức này -> failed
  TOPUP_RETRY_MINUTES: 10, // quá mức trên mà vẫn chưa rõ thì hỏi thưa lại
  TOPUP_GIVE_UP_HOURS: 24,

  // Trợ lý AI, số câu mỗi tài xế
  ASSISTANT_PER_MINUTE: 10,
  ASSISTANT_PER_DAY: 50,
};
