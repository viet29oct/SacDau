import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { afterAuthPath } from '../utils/roleDashboard';
import Input from '../components/ui/Input';
import PasswordInput from '../components/auth/PasswordInput';
import ChargingBattery from '../components/auth/ChargingBattery';
import TurnstileWidget, { TURNSTILE_SITE_KEY } from '../components/auth/TurnstileWidget';
import '../styles/ops.css';

export default function LoginPage() {
  const { user, login, clearLoggedOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const tiltRef = useRef(null);
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const captchaRef = useRef(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const waitingCaptcha = Boolean(TURNSTILE_SITE_KEY) && !captchaToken;
  // Đăng nhập xong: thẻ mờ đi, pin đầy 100%, pháo giấy, ~1,6s sau mới chuyển trang
  const [done, setDone] = useState(false);
  const leaveTimer = useRef(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  useEffect(() => clearLoggedOut(), [clearLoggedOut]);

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
    setSubmitting(true);
    try {
      const me = await login(form.email, form.password, captchaToken);
      const target = afterAuthPath(location.state, me.role);
      setDone(true);
      leaveTimer.current = setTimeout(() => navigate(target, { replace: true }), 1600);
    } catch (err) {
      setError(err.message ?? 'Đăng nhập thất bại');
      // Token đã bị backend dùng, lần gửi sau cần token mới
      captchaRef.current?.reset();
    } finally {
      setSubmitting(false);
    }
  }

  // Đã đăng nhập từ trước thì không cần form. Vừa đăng nhập ở đây thì để leaveTimer chuyển trang
  if (user && !submitting && !done) return <Navigate to={afterAuthPath(location.state, user.role)} replace />;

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
        <h1 className="ops-auth__title">Đăng nhập SạcĐâu</h1>
        <p className="ops-auth__sub">Theo dõi cổng trống, ví và phiên sạc.</p>

        <form onSubmit={handleSubmit} className="ops-auth__form">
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
            autoComplete="current-password"
            required
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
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
            {done ? 'Đã sạc đầy · đang vào…' : submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
          <p className="ops-sr" role="status">
            {done ? 'Đăng nhập thành công, đang chuyển tới trang của bạn.' : ''}
          </p>
          <p className="ops-auth__alt">
            Chưa có tài khoản?{' '}
            <Link to="/register" state={location.state} className="link">
              Đăng ký
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
}
