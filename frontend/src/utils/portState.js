// Còn lượt giữ trụ hiệu lực. So giờ vì web có thể chưa nhận được port:hold báo hết giữ
export const isReserved = (port, now = Date.now()) =>
  Boolean(port.reservedUntil) && new Date(port.reservedUntil).getTime() > now;

// Trạng thái hiển thị của một cổng. Màu của từng tone: --state-* trong tokens.css
export function portState(port) {
  if (port.serviceStatus === 'maintenance') return { text: 'Bảo trì', tone: 'down' };
  if (!port.online) return { text: 'Mất kết nối', tone: 'down' };
  if (port.status === 'fault') return { text: 'Lỗi thiết bị', tone: 'down' };
  if (port.status === 'finished') return { text: 'Chờ rút súng', tone: 'busy' };
  if (port.status === 'charging') return { text: 'Đang sạc', tone: 'busy' };
  if (isReserved(port)) return { text: 'Đang giữ chỗ', tone: 'busy' };
  if (port.status === 'plugged') return { text: 'Đã cắm súng', tone: 'busy' };
  return { text: 'Đang trống', tone: 'free' };
}

export const freeCount = (station) => station.ports?.filter((p) => portState(p).tone === 'free').length ?? 0;

// Màu cả trạm: còn cổng trống > có cổng đang bận > không dùng được.
// 'off' là xám: trên bản đồ, đỏ dành cho vùng trống trạm
export function getStationTone(station, countFree = freeCount) {
  if (!station || station.isActive === false) return 'off';
  if (countFree(station) > 0) return 'free';
  return station.ports?.some((p) => portState(p).tone === 'busy') ? 'busy' : 'off';
}
