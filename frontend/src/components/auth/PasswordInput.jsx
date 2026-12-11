import { useState } from 'react';

// Ô mật khẩu có nút Hiện/Ẩn. Dùng cùng class với components/ui/Input để giữ giao diện chung.
export default function PasswordInput({ id, label, hint, ...props }) {
  const [shown, setShown] = useState(false);
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label htmlFor={id} className="field__label">
        {label}
      </label>
      <div className="pw-field">
        <input
          {...props}
          id={id}
          name={id}
          className="field__input"
          type={shown ? 'text' : 'password'}
          aria-describedby={hintId}
        />
        <button
          type="button"
          className="pw-field__toggle"
          aria-pressed={shown}
          aria-controls={id}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? 'Ẩn' : 'Hiện'}
        </button>
      </div>
      {hint && (
        <p id={hintId} className="pw-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}
