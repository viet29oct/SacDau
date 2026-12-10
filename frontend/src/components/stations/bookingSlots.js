// Tiện ích tính khung giờ đặt chỗ theo giờ Việt Nam (UTC+7) và chuẩn hoá thông báo lỗi (docs/contracts.md)

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const DEFAULT_OPEN_HOUR = 6;
export const DEFAULT_CLOSE_HOUR = 22;
export const SLOT_STEP_MIN = 15;
export const DURATION_STEP_MIN = 30;
export const MIN_DURATION_MIN = 30;
export const MAX_DURATION_MIN = 240;
export const MAX_DAYS = 7;

export const DURATION_OPTIONS = [
  { minutes: 30, label: '30 phút' },
  { minutes: 60, label: '1 giờ' },
  { minutes: 90, label: '1,5 giờ' },
  { minutes: 120, label: '2 giờ' },
  { minutes: 180, label: '3 giờ' },
  { minutes: 240, label: '4 giờ' },
];

export const PERIODS = [
  { key: 'morning', label: 'Sáng', from: 360, to: 720 },
  { key: 'afternoon', label: 'Chiều', from: 720, to: 1080 },
  { key: 'evening', label: 'Tối', from: 1080, to: 1320 },
];

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const pad = (n) => String(n).padStart(2, '0');

export function getVnDateParts(date) {
  const vn = new Date(date.getTime() + VN_OFFSET_MS);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth() + 1,
    day: vn.getUTCDate(),
    weekday: vn.getUTCDay(),
    minutes: vn.getUTCHours() * 60 + vn.getUTCMinutes(),
  };
}

export function vnLocalToDate(year, month, day, totalMinutes) {
  return new Date(Date.UTC(year, month - 1, day, 0, totalMinutes) - VN_OFFSET_MS);
}

export function formatClock(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${pad(h)}:${pad(m)}`;
}

export function formatVnd(amount) {
  return `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')}đ`;
}

export function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} phút`;
  if (m === 0) return `${h} giờ`;
  return `${h} giờ ${m} phút`;
}

export function getMaxDuration(startMinutes, closeHour = DEFAULT_CLOSE_HOUR) {
  if (!Number.isFinite(startMinutes)) return 0;
  const remaining = closeHour * 60 - startMinutes;
  const capped = Math.min(MAX_DURATION_MIN, Math.floor(remaining / DURATION_STEP_MIN) * DURATION_STEP_MIN);
  return capped >= MIN_DURATION_MIN ? capped : 0;
}

export function buildDays(now, openHour = DEFAULT_OPEN_HOUR, closeHour = DEFAULT_CLOSE_HOUR) {
  const nowMs = now.getTime();
  const maxStartMs = nowMs + MAX_DAYS * 24 * 60 * 60 * 1000;
  const baseParts = getVnDateParts(now);
  const openMin = openHour * 60;
  const maxStartMin = closeHour * 60 - MIN_DURATION_MIN;

  const days = [];
  for (let offset = 0; offset < MAX_DAYS; offset += 1) {
    // Tính ngày bằng Date.UTC để tự xử lý qua tháng/năm
    const d = new Date(Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + offset));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const weekday = d.getUTCDay();
    const key = `${year}-${pad(month)}-${pad(day)}`;
    const shortDate = `${pad(day)}/${pad(month)}`;
    const shortTitle = offset === 0 ? 'Hôm nay' : offset === 1 ? 'Mai' : WEEKDAYS[weekday];
    const label =
      offset === 0
        ? 'Hôm nay'
        : offset === 1
          ? 'Mai'
          : `${WEEKDAYS[weekday]} ${shortDate}`;

    const slots = [];
    for (let m = openMin; m <= maxStartMin; m += SLOT_STEP_MIN) {
      const startMs = vnLocalToDate(year, month, day, m).getTime();
      if (startMs > nowMs && startMs <= maxStartMs) {
        slots.push(m);
      }
    }

    days.push({
      key,
      offset,
      year,
      month,
      day,
      shortTitle,
      shortDate,
      chipLabel: label,
      summaryLabel: label,
      slots,
    });
  }
  return days;
}

export function getAvailableDurations(startMinutes, closeHour = DEFAULT_CLOSE_HOUR) {
  if (!Number.isFinite(startMinutes)) return [];
  const closeMin = closeHour * 60;
  return DURATION_OPTIONS.filter((opt) => startMinutes + opt.minutes <= closeMin);
}

export function getPortPowerKw(port) {
  const raw = port?.maxPowerKw ?? port?.powerKw;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function getStationMaxPowerKw(station) {
  const portPowers = (station?.ports ?? []).map(getPortPowerKw).filter((v) => v !== null);
  if (portPowers.length > 0) return Math.max(...portPowers);
  const raw = station?.maxPowerKw ?? station?.powerKw;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function getStationTone(station, freeCountFn) {
  if (!station || station.isActive === false) return 'down';
  if (freeCountFn(station) > 0) return 'free';
  const hasCharging = station.ports?.some(
    (p) => p.serviceStatus !== 'maintenance' && p.online && p.status === 'charging',
  );
  return hasCharging ? 'busy' : 'down';
}

export function mapBookingError(err) {
  const code = err?.code;
  switch (code) {
    case 'UNPAID_SESSION_EXISTS':
      return {
        message: 'Bạn còn phiên sạc chưa thanh toán nên chưa thể đặt chỗ mới.',
        showDebtLink: true,
      };
    case 'BOOKING_CONFLICT':
      return {
        message:
          'Khung giờ này đã có người đặt hoặc trùng với lượt đặt khác của bạn. Hãy chọn giờ hoặc cổng khác.',
        showDebtLink: false,
      };
    case 'BOOKING_LIMIT_REACHED':
      return {
        message:
          'Bạn đã đạt giới hạn lượt giữ chỗ/đặt chỗ hoặc để quá hạn cọc nhiều lần trong 24 giờ.',
        showDebtLink: false,
      };
    case 'PORT_UNAVAILABLE':
      return {
        message:
          'Cổng này hiện đang bảo trì hoặc không sẵn sàng cho khung giờ gần. Hãy chọn cổng hoặc giờ khác.',
        showDebtLink: false,
      };
    case 'STATION_NOT_OPERATIONAL':
      return {
        message:
          'Trạm hiện tạm ngừng hoạt động hoặc chưa có quản lý trực nên chưa nhận đặt chỗ.',
        showDebtLink: false,
      };
    case 'VALIDATION_ERROR':
      return {
        message:
          err?.message ||
          'Thời gian đặt chỗ chưa hợp lệ (6:00–22:00, từ 15 phút đến 4 giờ, tối đa 7 ngày tới).',
        showDebtLink: false,
      };
    default:
      return {
        message: err?.message || 'Không thể đặt chỗ lúc này. Vui lòng thử lại.',
        showDebtLink: false,
      };
  }
}
