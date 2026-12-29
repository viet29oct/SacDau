import { useState } from 'react';

// off: mắt gạch chéo. Mask khoét một khe cạnh nét gạch để nét không dính vào con mắt.
function EyeIcon({ off, maskId }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {off && (
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="#fff" stroke="none" />
          <path d="M6 21L21 6" stroke="#000" strokeWidth="2.5" />
        </mask>
      )}
      <g mask={off ? `url(#${maskId})` : undefined}>
        <path d="M2 12c2.6-4 6-6.2 10-6.2S19.4 8 22 12c-2.6 4-6 6.2-10 6.2S4.6 16 2 12z" />
        <circle cx="12" cy="12" r="3.3" />
      </g>
      {off && <path d="M4.5 19.5l15-15" />}
    </svg>
  );
}

// Ô mật khẩu có nút con mắt để hiện/ẩn. Dùng cùng class với components/ui/Input để giữ giao diện chung.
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
          aria-label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          aria-controls={id}
          onClick={() => setShown((v) => !v)}
        >
          <EyeIcon off={shown} maskId={`${id}-eye-gap`} />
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
