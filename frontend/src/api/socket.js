import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getTokens } from './client';

// Một kết nối WebSocket dùng chung cho cả app (docs/contracts.md mục 1b).
// port:update ai cũng nhận; session:update và alert chỉ tới sau khi gửi auth bằng accessToken.
const RECONNECT_MS = 3000;

const wsUrl = () => `${import.meta.env.VITE_API_URL.replace(/^http/, 'ws')}/ws`;

const listeners = new Map();
let socket = null;
let reconnectTimer = null;
let sentToken = null;
// Token server đã từ chối (hết hạn). Không gửi lại token này, chờ client.js refresh ra token mới.
let rejectedToken = null;

// 'connecting' | 'open' | 'closed'. Chỉ có kết nối khi đang có component nghe event,
// nên trang chỉ dùng useSocketStatus() mà không subscribe gì sẽ luôn thấy 'closed'.
let status = 'closed';
const statusListeners = new Set();

function setStatus(next) {
  if (status === next) return;
  status = next;
  for (const notify of statusListeners) notify();
}

function sendAuth() {
  const { accessToken } = getTokens();
  if (!accessToken || accessToken === sentToken || accessToken === rejectedToken) return;
  if (socket?.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: 'auth', token: accessToken }));
  sentToken = accessToken;
}

function connect() {
  if (socket || listeners.size === 0) return;
  const ws = new WebSocket(wsUrl());
  socket = ws;
  sentToken = null;
  setStatus('connecting');

  ws.onopen = () => {
    setStatus('open');
    sendAuth();
  };
  ws.onmessage = (e) => {
    let message;
    try {
      message = JSON.parse(e.data);
    } catch {
      return;
    }
    for (const handler of listeners.get(message.event) ?? []) handler(message.payload);
  };
  ws.onclose = (e) => {
    // Kết nối cũ đóng muộn sau closeSocket() thì bỏ qua, không đè kết nối mới.
    if (socket !== ws) return;
    if (e.code === 4401) rejectedToken = sentToken;
    socket = null;
    setStatus('closed');
    if (listeners.size > 0) reconnectTimer = setTimeout(connect, RECONNECT_MS);
  };
}

export function subscribe(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  clearTimeout(reconnectTimer);
  connect();
  sendAuth();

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
