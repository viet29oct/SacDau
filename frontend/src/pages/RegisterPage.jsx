import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { afterAuthPath } from '../utils/roleDashboard';
import Input from '../components/ui/Input';
import PasswordInput from '../components/auth/PasswordInput';
import ChargingBattery from '../components/auth/ChargingBattery';
import TurnstileWidget, { TURNSTILE_SITE_KEY } from '../components/auth/TurnstileWidget';
import '../styles/ops.css';

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  // Tới từ trang đăng nhập (vd đang mở trang trụ): đăng ký xong quay lại đúng trang đó
  const location = useLocation();
  const tiltRef = useRef(null);
  // Tự đăng ký luôn là tài xế; tài khoản quản lý trạm do admin cấp (docs/LUONG_NGHIEP_VU.md mục 2)
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  // Ô nhập lại để riêng, không gửi lên API
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const captchaRef = useRef(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const waitingCaptcha = Boolean(TURNSTILE_SITE_KEY) && !captchaToken;
  // Đăng ký xong: thẻ mờ đi, pin liền một khối xanh, pháo giấy, ~1,6s sau mới chuyển trang (giống trang đăng nhập)
  const [done, setDone] = useState(false);
  const leaveTimer = useRef(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);

  function handleMouseMove(e) {
    const el = tiltRef.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width - 0.5).toFixed(3);
    const my = ((e.clientY - rect.top) / rect.height - 0.5).toFixed(3);
    el.style.setProperty('--mx', mx);
    el.style.setProperty('--my', my);
  }

  function handleMouseLeave() {
    const el = tiltRef.current;
    if (!el) return;
    el.style.setProperty('--mx', '0');
    el.style.setProperty('--my', '0');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    // required của input vẫn cho qua tên toàn dấu cách
    if (!form.name.trim()) {
      setError('Hãy nhập họ tên');
      document.getElementById('name')?.focus();
      return;
    }
    if (confirm !== form.password) {
      setError('Mật khẩu nhập lại không khớp');
      document.getElementById('password-confirm')?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const user = await register({ ...form, captchaToken });
      setDone(true);
      leaveTimer.current = setTimeout(() => navigate(afterAuthPath(location.state, user.role), { replace: true }), 1600);
    } catch (err) {
      setError(err.message ?? 'Đăng ký thất bại');
      // Token đã bị backend dùng, lần gửi sau cần token mới
      captchaRef.current?.reset();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={`ops-auth${done ? ' is-success' : ''}`} onMouseMove={handleMouseMove} onMouseLeave={handleMouseLeave}>
      <a className="skip" href="#main">
        Bỏ qua tới biểu mẫu
      </a>
      <Link to="/" className="ops-auth__brand" aria-label="SạcĐâu, trang chủ">
        SạcĐâu
      </Link>

      <div className="ops-auth__bg keep-motion" aria-hidden="true">
        <div className="ops-battery-tilt" ref={tiltRef}>
          <div className="ops-battery-float keep-motion">
            <ChargingBattery fast={submitting} full={done} />
          </div>
        </div>
      </div>

      <main id="main" className="ops-auth__card keep-motion">
        <h1 className="ops-auth__title">Đăng ký SạcĐâu</h1>
        <p className="ops-auth__sub">Tài khoản tài xế; quản lý trạm do công ty cấp.</p>

        <form onSubmit={handleSubmit} className="ops-auth__form">
          <Input
            id="name"
            label="Họ tên"
            autoComplete="name"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <PasswordInput
            id="password"
            label="Mật khẩu"
            autoComplete="new-password"
            hint="Ít nhất 8 ký tự."
            minLength={8}
            maxLength={72}
            required
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <PasswordInput
            id="password-confirm"
            label="Nhập lại mật khẩu"
            autoComplete="new-password"
            maxLength={72}
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <TurnstileWidget ref={captchaRef} onToken={setCaptchaToken} onLoadError={setError} />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="ops-auth__submit"
            disabled={submitting || done || waitingCaptcha}
            aria-busy={submitting || undefined}
          >
            {done ? 'Đã sạc đầy · đang vào…' : submitting ? 'Đang đăng ký…' : 'Đăng ký'}
          </button>
          <p className="ops-sr" role="status">
            {done ? 'Đăng ký thành công, đang chuyển tới trang của bạn.' : ''}
          </p>
          <p className="ops-auth__alt">
            Đã có tài khoản?{' '}
            <Link to="/login" state={location.state} className="link">
              Đăng nhập
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
}
