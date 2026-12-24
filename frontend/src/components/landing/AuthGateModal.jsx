import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

export default function AuthGateModal({ open, onClose }) {
  const navigate = useNavigate();
  const panelRef = useRef(null);
  const primaryRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    primaryRef.current?.focus();
    function handleKey(e) {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab') return;
      // Giữ Tab trong hộp. Bấm vào chữ thì focus rơi về body, lúc đó cũng kéo lại vào hộp
      const buttons = [...panelRef.current.querySelectorAll('button')];
      const edge = e.shiftKey ? buttons[0] : buttons.at(-1);
      if (document.activeElement !== edge && buttons.includes(document.activeElement)) return;
      e.preventDefault();
      (e.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="dialog" onClick={onClose}>
      <div
        ref={panelRef}
        className="dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-gate-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="auth-gate-title">Cần đăng nhập</h2>
        <p>Bạn cần đăng nhập để vào khu vực này của hệ thống. Chưa có tài khoản tài xế thì đăng ký trước.</p>
        <div className="dialog__actions">
          <button type="button" onClick={onClose} className="btn">
            Đóng
          </button>
          <button type="button" onClick={() => navigate('/register')} className="btn">
            Đăng ký
          </button>
          <button
            type="button"
            ref={primaryRef}
            onClick={() => navigate('/login')}
            className="btn btn--primary"
          >
            Đăng nhập
          </button>
        </div>
      </div>
    </div>
  );
}
