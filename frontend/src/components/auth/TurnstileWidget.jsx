import { useEffect, useImperativeHandle, useRef } from 'react';

// Captcha Cloudflare Turnstile cho trang đăng nhập/đăng ký. Không có site key thì không hiện gì
// (backend cũng để trống TURNSTILE_SECRET_KEY nên không đòi token).
export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '';

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

// Script chỉ tải một lần cho cả app; tải hỏng thì lần sau thử lại
let scriptPromise = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_SRC;
      script.async = true;
      script.onload = () => resolve(window.turnstile);
      script.onerror = () => {
        scriptPromise = null;
        script.remove();
        reject(new Error('turnstile script'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

// onToken nhận token mới, hoặc '' khi token hết hạn / bị reset.
// ref.reset(): token chỉ dùng được một lần, nên trang gọi reset sau mỗi lần gửi form bị lỗi.
export default function TurnstileWidget({ ref, onToken, onLoadError }) {
  const boxRef = useRef(null);
  const widgetId = useRef(null);
  const handlers = useRef({ onToken, onLoadError });
  useEffect(() => {
    handlers.current = { onToken, onLoadError };
  });

  useImperativeHandle(
    ref,
    () => ({
      reset() {
        if (widgetId.current == null) return;
        window.turnstile?.reset(widgetId.current);
        handlers.current.onToken?.('');
      },
    }),
    [],
  );

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return undefined;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !boxRef.current) return;
        widgetId.current = turnstile.render(boxRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'light',
          size: 'flexible',
          language: 'vi',
          callback: (token) => handlers.current.onToken?.(token),
          'expired-callback': () => handlers.current.onToken?.(''),
          'error-callback': () => handlers.current.onToken?.(''),
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onLoadError?.('Không tải được captcha, kiểm tra mạng rồi tải lại trang');
      });
    return () => {
      cancelled = true;
      if (widgetId.current != null) {
        window.turnstile?.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, []);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={boxRef} />;
}
