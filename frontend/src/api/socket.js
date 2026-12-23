import { useEffect, useRef, useSyncExternalStore } from 'react';
import { isSessionGone, onSessionGone, onSessionRefresh, refreshSession } from './client';

// Một kết nối WebSocket dùng chung cho cả app (docs/contracts.md mục 1b).
// port:update ai cũng nhận; session:update và alert chỉ tới khi handshake mang cookie đăng nhập hợp lệ.
const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 30000;
const STABLE_MS = 10000;

const wsUrl = () => `${import.meta.env.VITE_API_URL.replace(/^http/, 'ws')}/ws`;

const listeners = new Map();
let socket = null;
let retryTimer = null;
let stableTimer = null;
let attempts = 0;
let authTried = false; // đã refresh ngay một lần từ sau lần nối ổn gần nhất
let authed = false; // kết nối đang mở có mang phiên đăng nhập
let guest = false; // phiên hết hẳn: chỉ nối như khách để nhận port:update, không refresh nữa
let stopped = false; // nối như khách mà vẫn bị từ chối, thôi không nối nữa

// 'connecting' | 'open' | 'closed'. Chỉ có kết nối khi đang có component nghe event,
// nên trang chỉ dùng useSocketStatus() mà không subscribe gì sẽ luôn thấy 'closed'.
let status = 'closed';
const statusListeners = new Set();

function setStatus(next) {
  if (status === next) return;
  status = next;
  for (const notify of statusListeners) notify();
}

function resetRetry() {
  attempts = 0;
  authTried = false;
}

function retryLater(run) {
  const wait = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempts);
  attempts += 1;
  clearTimeout(retryTimer);
  // Lệch ngẫu nhiên để server bật lại không bị mọi máy nối vào cùng lúc
  retryTimer = setTimeout(run, wait * (0.8 + Math.random() * 0.2));
}

async function renewSession() {
  if (socket || listeners.size === 0) return;
  try {
    await refreshSession(); // được thì onSessionRefresh nối lại ngay
  } catch (err) {
    // Trong lúc chờ đã có kết nối mới (vừa đăng nhập) hoặc không còn ai nghe: kết quả này hết giá trị
    if (socket || listeners.size === 0) return;
    if (!isSessionGone(err)) retryLater(renewSession); // 401 thì onSessionGone lo
  }
}

function connect() {
  if (socket || stopped || listeners.size === 0) return;
  const ws = new WebSocket(wsUrl());
  const asGuest = guest;
  socket = ws;
  authed = false;
  setStatus('connecting');

  ws.onopen = () => {
    setStatus('open');
    // Không reset ngay: server mở xong mới đóng 4401
    stableTimer = setTimeout(resetRetry, STABLE_MS);
  };
  ws.onmessage = (e) => {
    let message;
    try {
      message = JSON.parse(e.data);
    } catch {
      return;
    }
    if (message.event === 'auth:ok') {
      authed = true;
      guest = false; // đăng nhập lại ở tab khác thì tab này cũng có cookie mới
      resetRetry();
    }
    for (const handler of listeners.get(message.event) ?? []) handler(message.payload);
  };
  ws.onclose = (e) => {
    // Kết nối cũ đóng muộn sau closeSocket() thì bỏ qua, không đè kết nối mới.
    if (socket !== ws) return;
    socket = null;
    clearTimeout(stableTimer);
    setStatus('closed');
    if (listeners.size === 0) return;
    if (e.code !== 4401) {
      retryLater(connect);
      return;
    }
    if (asGuest) {
      stopped = true;
      return;
    }
    if (guest) {
      connect(); // mở bằng cookie cũ, refresh vừa bị từ chối trong lúc chờ
      return;
    }
    // 4401: cookie access hết hạn. Refresh rồi mà vẫn bị từ chối thì giãn dần, không lặp dồn dập
    if (authTried) {
      retryLater(renewSession);
      return;
    }
    authTried = true;
    renewSession();
  };
}

// Cookie đổi thì phải handshake lại, server mới biết là ai
function handshake() {
  clearTimeout(retryTimer);
  clearTimeout(stableTimer);
  const old = socket;
  socket = null;
  old?.close();
  connect();
}

// Gọi sau khi đăng nhập, đăng ký
export function reconnectSocket() {
  guest = false;
  stopped = false;
  resetRetry();
  handshake();
}

// Giữ attempts, authTried: refresh được mà vẫn 4401 thì lần sau phải chờ
onSessionRefresh(() => {
  guest = false;
  stopped = false;
  handshake();
});

// Refresh 401 đã xoá cookie nên nối lại là khách. Kết nối đang mở mà không mang phiên thì để yên:
// khách chưa từng đăng nhập cũng đi qua đây mỗi lần mở trang
onSessionGone(() => {
  if (guest) return;
  guest = true;
  if (authed || !socket) handshake();
});

window.addEventListener('online', () => {
  if (socket || stopped || listeners.size === 0) return;
  clearTimeout(retryTimer);
  resetRetry();
  connect();
});

export function subscribe(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  stopped = false; // mở trang khác thì được thử lại một lần
  clearTimeout(retryTimer);
  connect();

  return () => {
    const set = listeners.get(event);
    set?.delete(handler);
    if (set?.size === 0) listeners.delete(event);
  };
}

// Gọi khi đăng xuất, để kết nối không còn nhận dữ liệu của người vừa thoát.
export function closeSocket() {
  clearTimeout(retryTimer);
  clearTimeout(stableTimer);
  guest = false;
  stopped = false;
  resetRetry();
  listeners.clear();
  socket?.close();
  socket = null;
  setStatus('closed');
}

// Trạng thái kết nối WebSocket hiện tại, render lại khi đổi. Dùng cho nhãn "Live".
export function useSocketStatus() {
  return useSyncExternalStore(
    (notify) => {
      statusListeners.add(notify);
      return () => statusListeners.delete(notify);
    },
    () => status,
  );
}

// Nghe một event trong component. handler đổi mỗi lần render cũng không đăng ký lại.
export function useSocketEvent(event, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => subscribe(event, (payload) => ref.current(payload)), [event]);
}

// Event phát lúc đang mất kết nối là mất luôn, nên nối lại được hoặc quay lại tab thì tải lại dữ liệu.
// Lần open đầu bỏ qua vì trang vừa tải xong.
export function useSocketResync(refresh) {
  const ref = useRef(refresh);
  ref.current = refresh;
  const current = useSocketStatus();
  const opened = useRef(false);
  const dropped = useRef(false);

  useEffect(() => {
    if (current !== 'open') {
      if (opened.current) dropped.current = true;
      return;
    }
    if (dropped.current) ref.current();
    opened.current = true;
    dropped.current = false;
  }, [current]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') ref.current();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
}
