import { useEffect, useRef } from 'react';

// Nghe event `port:update` (kênh công khai, contracts.md mục 1b).
// TODO: chuyển sang src/api/socket.js khi Việt push file đó lên feature/demo.
function wsUrl() {
  const api = import.meta.env.VITE_API_URL ?? '';
  return `${api.replace(/^http/, 'ws').replace(/\/+$/, '')}/ws`;
}

export default function usePortUpdates(onUpdate) {
  const handlerRef = useRef(onUpdate);
  handlerRef.current = onUpdate;

  useEffect(() => {
    let ws;
    let retryTimer;
    let stopped = false;

    function connect() {
      ws = new WebSocket(wsUrl());
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event === 'port:update') handlerRef.current(msg.payload);
        } catch {
          // bỏ qua message không phải JSON
        }
      };
      ws.onclose = () => {
        if (!stopped) retryTimer = setTimeout(connect, 3000);
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);
}
