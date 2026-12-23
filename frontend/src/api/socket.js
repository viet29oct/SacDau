import { useEffect, useRef, useSyncExternalStore } from 'react';
import { onSessionRefresh, refreshSession } from './client';

// Một kết nối WebSocket dùng chung cho cả app (docs/contracts.md mục 1b).
// port:update ai cũng nhận; session:update và alert chỉ tới khi handshake mang cookie đăng nhập hợp lệ.
const RECONNECT_MS = 3000;

const wsUrl = () => `${import.meta.env.VITE_API_URL.replace(/^http/, 'ws')}/ws`;

const listeners = new Map();
let socket = null;
let reconnectTimer = null;
// Đã refresh một lần sau 4401 mà vẫn bị từ chối thì thôi, không kết nối lại vòng vòng
let authRetried = false;

// 'connecting' | 'open' | 'closed'. Chỉ có kết nối khi đang có component nghe event,
// nên trang chỉ dùng useSocketStatus() mà không subscribe gì sẽ luôn thấy 'closed'.
let status = 'closed';
const statusListeners = new Set();

function setStatus(next) {
  if (status === next) return;
  status = next;
  for (const notify of statusListeners) notify();
}

function connect() {
  if (socket || listeners.size === 0) return;
  const ws = new WebSocket(wsUrl());
  socket = ws;
  setStatus('connecting');

  ws.onopen = () => setStatus('open');
  ws.onmessage = (e) => {
    let message;
    try {
      message = JSON.parse(e.data);
    } catch {
      return;
    }
    if (message.event === 'auth:ok') authRetried = false;
    for (const handler of listeners.get(message.event) ?? []) handler(message.payload);
  };
  ws.onclose = (e) => {
    // Kết nối cũ đóng muộn sau closeSocket() thì bỏ qua, không đè kết nối mới.
    if (socket !== ws) return;
    socket = null;
    setStatus('closed');
    if (listeners.size === 0) return;
    if (e.code !== 4401) {
      reconnectTimer = setTimeout(connect, RECONNECT_MS);
      return;
    }
    // 4401: cookie access hết hạn. Refresh được thì onSessionRefresh kết nối lại ngay; refresh hỏng thì
    // server đã xoá cookie, lần kết nối sau là kênh công khai.
    if (authRetried) return;
    authRetried = true;
    refreshSession()
      .catch(() => {})
      .finally(() => {
        reconnectTimer = setTimeout(connect, RECONNECT_MS);
      });
  };
}

// Gọi sau khi đăng nhập hoặc refresh: cookie đổi, phải handshake lại thì server mới biết là ai
export function reconnectSocket() {
  clearTimeout(reconnectTimer);
  const old = socket;
  socket = null;
  old?.close();
  connect();
}

onSessionRefresh(reconnectSocket);

export function subscribe(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  clearTimeout(reconnectTimer);
  connect();

  return () => {
    const set = listeners.get(event);
    set?.delete(handler);
    if (set?.size === 0) listeners.delete(event);
  };
}

// Gọi khi đăng xuất, để kết nối không còn nhận dữ liệu của người vừa thoát.
export function closeSocket() {
  clearTimeout(reconnectTimer);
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
