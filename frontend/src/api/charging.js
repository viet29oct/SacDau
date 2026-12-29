import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiRequest } from './client';
import { useSocketEvent, useSocketStatus } from './socket';

// Mọi lời gọi API của luồng sạc bằng ví (docs/LUONG_NGHIEP_VU.md); trang chỉ import từ đây
export const getPortByCode = (code) => api.get(`/ports/by-code/${encodeURIComponent(code)}`);
export const getConfig = () => api.get('/config');
// Không lấy được /config thì dùng số mặc định, trang vẫn chạy
export const getConfigOrDefault = () => getConfig().then((c) => ({ ...FALLBACK_CONFIG, ...c })).catch(() => FALLBACK_CONFIG);
export const startSession = (portCode, amountLimit) => api.post('/sessions', { portCode, amountLimit });
export const stopSession = (id) => api.post(`/sessions/${id}/stop`);
export const getSession = (id) => api.get(`/sessions/${id}`);
// Các trang coi null là đang tải, nên phản hồi hỏng cũng phải ra danh sách
export const getMySessions = () => api.get('/sessions/me').then((list) => (Array.isArray(list) ? list : []));
export const getWallet = () => api.get('/wallet');
export const topupWallet = (amount) => api.post('/wallet/topup', { amount });
export const getCheckoutUrl = (paymentId) => api.get(`/payments/${paymentId}/checkout`);
export const getPriceTiers = () => api.get('/price-tiers');
// client.js chưa có api.put nên gọi thẳng apiRequest với PUT
export const savePriceTiers = (tiers) => apiRequest('/price-tiers', { method: 'PUT', body: JSON.stringify(tiers) });
export const updatePortPower = (portId, maxPowerKw) => api.patch(`/ports/${portId}`, { maxPowerKw });
export const getStationSessions = (stationId) => api.get(`/stations/${stationId}/sessions`);
export const getRevenueReport = (qs) => api.get(`/reports/revenue?${qs}`);
export const getUsageReport = (qs) => api.get(`/reports/usage?${qs}`);

export const OPEN_STATES = ['starting', 'charging', 'finished'];
export const CANCEL_REASONS = ['no_response', 'start_rejected', 'plug_timeout'];
export const IDLE_FEE_REASONS = ['energy_limit', 'user_stop', 'vehicle_full'];
export const END_REASON_TEXT = {
  no_response: 'Trụ không phản hồi, hãy thử lại hoặc đổi trụ khác',
  start_rejected: 'Trụ đang gặp sự cố, hãy đổi trụ khác',
  plug_timeout: 'Bạn chưa cắm súng trong 2 phút nên phiên đã huỷ',
  energy_limit: 'Đã sạc đủ mức bạn chọn',
  user_stop: 'Bạn đã dừng sạc',
  staff_stop: 'Trạm đã dừng phiên sạc',
  vehicle_full: 'Xe đã đầy pin',
  unplugged: 'Bạn đã rút súng',
  offline_timeout: 'Trụ mất kết nối quá 10 phút nên đã tự dừng',
  over_temp: 'Trụ quá nóng nên đã tự ngắt, hãy rút súng và đổi trụ khác',
  device_fault: 'Trụ gặp lỗi nên đã dừng, bạn chỉ trả phần điện đã sạc',
  device_restart: 'Trụ khởi động lại nên phiên đã dừng, bạn chỉ trả phần điện đã ghi nhận',
  lost_signal: 'Trụ mất kết nối, phiên được chốt theo số đo cuối',
  manual_close: 'Phiên được nhân viên đóng',
  device_idle: 'Phiên theo luồng cũ',
};
export const END_REASON_LABEL = {
  energy_limit: 'Đủ mức chọn', user_stop: 'Bạn dừng', staff_stop: 'Trạm dừng', vehicle_full: 'Đầy pin',
  unplugged: 'Rút súng', offline_timeout: 'Mất kết nối', over_temp: 'Quá nhiệt', device_fault: 'Lỗi trụ',
  device_restart: 'Trụ khởi động lại', lost_signal: 'Mất tín hiệu', manual_close: 'Nhân viên đóng',
  no_response: 'Trụ không phản hồi', start_rejected: 'Trụ từ chối', plug_timeout: 'Chưa cắm súng', device_idle: 'Phiên cũ',
};
export const TX_TYPE_LABEL = { topup: 'Nạp ví', charge: 'Tiền điện', idle_fee: 'Phí chiếm chỗ', adjustment: 'Điều chỉnh' };
// Khung giá theo giờ (contracts.md: Port.prices, PriceBand)
export const PRICE_BANDS = ['offPeak', 'normal', 'peak'];
export const BAND_LABEL = { offPeak: 'Thấp điểm', normal: 'Bình thường', peak: 'Cao điểm' };
const daysText = (days) => (days.length === 7 ? 'hằng ngày' : days.join() === '1,2,3,4,5,6' ? 'thứ 2–7' : `thứ ${days.map((d) => (d === 0 ? 'CN' : d + 1)).join(', ')}`);
export const bandTime = (b) => `${b.from}–${b.to} ${daysText(b.days)}`;
export const bandHoursText = (bands) =>
  bands.map((b) => `${BAND_LABEL[b.band]} ${bandTime(b)}`).join(' · ');
// Tiền điện tới lúc này, do server tính theo giá từng khung
export const runningCost = (session) => (session.energyBands ?? []).reduce((sum, b) => sum + b.cost, 0);

export const FALLBACK_CONFIG = { priceTiers: [], priceBands: [], minBalance: 20000, defaultAmountLimit: 100000, idleGraceMinutes: 15, idleFeePerMin: 1000, idleFeeCap: 100000, holdMinutes: 30 };

export const createBooking = (portId) => api.post('/bookings', { portId });
export const getMyBookings = () => api.get('/bookings/me');
export const cancelBooking = (id, reason) => api.patch(`/bookings/${id}/cancel`, reason ? { reason } : {});
// Server đóng lượt quá giờ trễ tối đa 30 giây nên phải so giờ, không chỉ nhìn status
export const findActiveHold = (bookings, now = Date.now()) =>
  bookings.find((b) => b.status === 'confirmed' && new Date(b.endTime).getTime() > now) ?? null;

export const findOpenSession = (sessions) => sessions.find((s) => OPEN_STATES.includes(s.state)) ?? null;

// Phản hồi HTTP của /stop có thể tới sau session:update (finished), nên không để bản cũ hơn đè lên
const STATE_ORDER = { starting: 0, charging: 1, finished: 2, closed: 3, cancelled: 3 };
export const laterSession = (prev, next) =>
  prev?.id === next.id && STATE_ORDER[prev.state] > STATE_ORDER[next.state] ? prev : next;
// Ước tính cho trang sạc: kWh làm tròn xuống 3 số lẻ, phút làm tròn lên
export const estimateCharge = (amount, pricePerKwh, maxPowerKw) => {
  const kwh = Math.floor((amount * 1000) / pricePerKwh) / 1000;
  return { kwh, minutes: Math.ceil((kwh / maxPowerKw) * 60) };
};
// Mốc đổi giá gần nhất trong các cổng (ms), null là không có
export const nextPriceChange = (ports) => {
  const times = ports.filter((p) => p.nextPrice?.from).map((p) => new Date(p.nextPrice.from).getTime());
  return times.length ? Math.min(...times) : null;
};
export const pricesForPower = (tiers, maxPowerKw) =>
  [...tiers].sort((a, b) => b.minPowerKw - a.minPowerKw).find((t) => t.minPowerKw <= maxPowerKw)?.prices ?? null;
// Phút còn lại trước khi tính phí chiếm chỗ; âm là đã bắt đầu tính
export const idleGraceLeftMs = (session, now, graceMinutes = 15) =>
  new Date(session.finishedAt).getTime() + graceMinutes * 60000 - now;
// Trụ mất mạng lúc chờ rút súng thì server chỉ tính phí tới bản tin cuối (LUONG_NGHIEP_VU.md mục 7).
// Trả về mốc đó (ms), null là trụ vẫn có mạng
export const idleFeeCutoff = (port) =>
  port && !port.online && port.lastSeenAt ? new Date(port.lastSeenAt).getTime() : null;

const POLL_MS = 5000;
const LOST_AFTER_MS = 5000; // đứt ngắn hơn thì thường tự nối lại, không cần báo

// Theo dõi một phiên: WebSocket là chính, hỏi lại khi kết nối lại, khi quay lại tab,
// và poll khi phiên đang chờ trụ trả lời (lúc khởi động hoặc lúc đang dừng)
export function useLiveSession(sessionId) {
  const [session, setRaw] = useState(null);
  const [syncedAt, setSyncedAt] = useState(null); // ms, lúc nhận dữ liệu gần nhất
  const [lost, setLost] = useState(false);
  const online = useSocketStatus() === 'open';

  const setSession = useCallback((next) => {
    setRaw(next);
    setSyncedAt(Date.now());
  }, []);

  // Phiên đang theo dõi, null khi đã gỡ: kết quả API về muộn thì so với đây để bỏ
  const watching = useRef(null);
  useEffect(() => {
    watching.current = sessionId;
    return () => {
      watching.current = null;
    };
  }, [sessionId]);

  // Trả về true khi đã nhận được dữ liệu mới
  const refresh = useCallback(async () => {
    if (!sessionId) return false;
    const s = await getSession(sessionId).catch(() => null);
    if (s?.id !== sessionId || watching.current !== sessionId) return false;
    setSession((prev) => laterSession(prev, s));
    return true;
  }, [sessionId, setSession]);

  // Tải lần đầu, và tải lại mỗi khi nối lại được; chỉ hết "mất kết nối" khi đã có số liệu mới
  useEffect(() => {
    if (!sessionId) {
      setRaw(null);
      setSyncedAt(null);
      setLost(false);
      return undefined;
    }
    let timer;
    let stopped = false;
    const run = async () => {
      const ok = await refresh();
      if (stopped || !online) return;
      if (ok) setLost(false);
      else timer = setTimeout(run, POLL_MS);
    };
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [sessionId, online, refresh]);

  // Theo online chứ không theo status: closed <-> connecting lúc nối lại không được đếm lại từ đầu
  useEffect(() => {
    if (!sessionId || online) return undefined;
    const t = setTimeout(() => setLost(true), LOST_AFTER_MS);
    return () => clearTimeout(t);
  }, [sessionId, online]);

  useSocketEvent('session:update', (s) => {
    if (s.id === sessionId) setSession(s);
  });

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const waiting = session?.state === 'starting' || (session?.state === 'charging' && !!session.stopRequestedAt);
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [waiting, refresh]);

  return { session, setSession, refresh, syncedAt, lost };
}
