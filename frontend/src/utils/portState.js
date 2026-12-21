// Trạng thái hiển thị của một cổng, cùng cách tính với StationsPage và StationDashboardPage
export function portState(port) {
  if (port.serviceStatus === 'maintenance') return { text: 'Bảo trì', tone: 'down' };
  if (!port.online) return { text: 'Mất kết nối', tone: 'down' };
  if (port.status === 'fault') return { text: 'Lỗi thiết bị', tone: 'down' };
  if (port.status === 'plugged') return { text: 'Đã cắm súng', tone: 'busy' };
  if (port.status === 'finished') return { text: 'Chờ rút súng', tone: 'busy' };
  if (port.status === 'charging') return { text: 'Đang sạc', tone: 'busy' };
  return { text: 'Đang trống', tone: 'free' };
}

export const freeCount = (station) => station.ports?.filter((p) => portState(p).tone === 'free').length ?? 0;
