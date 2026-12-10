import { useEffect, useRef, useState } from 'react';
import Input from './Input';

// Nhãn nút giữ nguyên, trạng thái báo qua aria-pressed: đổi cả hai thì
// trình đọc màn hình đọc thành "Ẩn mật khẩu, đã bấm" rất khó hiểu.
// toggleLabel: đặt khi trang có hơn một ô mật khẩu để hai nút không trùng tên.
export default function PasswordInput({ id, label, toggleLabel = 'Hiện mật khẩu', ...props }) {
  const [shown, setShown] = useState(false);
  const inputRef = useRef(null);

  // Gửi form thì che lại: trình quản lý mật khẩu nhận đúng ô mật khẩu,
  // và lần nhập sau (form tạo owner không rời trang) không hiện sẵn chữ.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return undefined;
    const hide = () => setShown(false);
    form.addEventListener('submit', hide);
    return () => form.removeEventListener('submit', hide);
  }, []);

  return (
    <div className={label ? 'password-field' : 'password-field password-field--bare'}>
      <Input
        id={id}
        label={label}
        {...props}
        ref={inputRef}
        type={shown ? 'text' : 'password'}
        // Luôn tắt (caller không đổi được): khi hiện chữ, trình duyệt có thể gửi mật khẩu đi soát chính tả
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
      />
      <button
        type="button"
        className="password-field__toggle"
        aria-label={toggleLabel}
        aria-pressed={shown}
        aria-controls={id}
        disabled={props.disabled}
        onClick={() => setShown((v) => !v)}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {shown && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </div>
  );
}
