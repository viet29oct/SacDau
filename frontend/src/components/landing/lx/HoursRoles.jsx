import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { ROLE_LABEL } from '../../../utils/roleDashboard';
import AuthGateModal from '../AuthGateModal';
import useInView from './useInView';

// Trạm không cần người trực nên phục vụ cả ngày (docs/LUONG_NGHIEP_VU.md)
const RULES = [
  ['Ví tối thiểu', '20.000đ để bắt đầu sạc'],
  ['Chờ cắm súng', '2 phút sau khi bấm'],
  ['Tự dừng', 'Khi đủ mức bạn chọn'],
  ['Phí chiếm chỗ', 'Sau 15 phút, 1.000đ/phút'],
  ['Công suất', 'Đến 120 kW tuỳ cổng'],
];

// Toạ độ trên mặt đồng hồ 24 giờ, 0:00 ở đỉnh.
const at = (h, r) => {
  const a = (h / 24) * 2 * Math.PI - Math.PI / 2;
  return [100 + r * Math.cos(a), 100 + r * Math.sin(a)];
};

function Dial() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  const h = now.getHours() + now.getMinutes() / 60;
  const [hx, hy] = at(h, 62);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return (
    <div className="lx-dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="80" className="lx-dial__track" />
        <circle cx="100" cy="100" r="80" className="lx-dial__open" />
        {Array.from({ length: 24 }, (_, i) => {
          const [a, b] = at(i, 94);
          const [c, d] = at(i, i % 6 ? 90 : 86);
          return <line key={i} x1={a} y1={b} x2={c} y2={d} className="lx-dial__tick" />;
        })}
        <text x="100" y="12" className="lx-dial__num">0</text>
        <text x="190" y="104" className="lx-dial__num">6</text>
        <text x="100" y="196" className="lx-dial__num">12</text>
        <text x="10" y="104" className="lx-dial__num">18</text>
        <line x1="100" y1="100" x2={hx} y2={hy} className="lx-dial__hand" />
        <circle cx="100" cy="100" r="5" className="lx-dial__hub" />
      </svg>
      <div className="lx-dial__label">
        <p className="lx-now lx-now--open">
          <span className="lx-num">Bây giờ {hh}:{mm}</span>
          <b>Đang mở cửa</b>
        </p>
        <ul className="lx-legend">
          <li><i className="is-open" />Mở cửa <b className="lx-num">0:00 – 24:00</b></li>
        </ul>
      </div>
    </div>
  );
}

export default function HoursRoles() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [gate, setGate] = useState(false);
  const [ref, inView] = useInView();

  function go(path) {
    if (!user) {
      // Quản lý trạm không tự đăng ký được, chỉ tài xế mới cần lời mời đăng ký
      if (path === '/station-dashboard') navigate('/login');
      else setGate(true);
      return;
    }
    navigate(path);
  }

  // Thẻ của vai trò khác: ProtectedRoute sẽ trả người dùng về trang chủ, nên nói rõ thay vì để nút bấm không đi đâu
  const otherRole = (roles) =>
    user && !roles.includes(user.role) ? (
      <p className="lx-role__note">Bạn đang đăng nhập bằng tài khoản {ROLE_LABEL[user.role]?.toLowerCase()}.</p>
    ) : null;

  return (
    <section ref={ref} className={`lx-sec lx-hr${inView ? ' is-in' : ''}`} aria-labelledby="hours-title">
      <div className="lx-wrap lx-hr__grid">
        <div className="lx-hours lx-reveal">
          <img className="lx-deco lx-deco--clock" src="/images/3d/clock.webp" width="760" height="709" alt="" loading="lazy" decoding="async" />
          <h2 id="hours-title">Mở cửa cả ngày, không cần đặt trước.</h2>
          <Dial />
          <dl className="lx-rules">
            {RULES.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="lx-roles">
          <h2 className="lx-reveal">Tài xế hay quản lý trạm?</h2>
          <article className="lx-role lx-role--driver lx-reveal" style={{ '--k': 1 }}>
            <img src="/images/3d/car.webp" width="760" height="462" alt="" loading="lazy" decoding="async" />
            <h3>Dành cho tài xế</h3>
            <p>Nạp ví, quét mã QR để sạc và xem lịch sử phiên sạc ở mọi trạm trong mạng lưới.</p>
            {otherRole(['driver']) ?? (
              <button type="button" className="lx-btn lx-btn--dark" onClick={() => go('/driver-dashboard')}>
                {user ? 'Vào trang tài xế' : 'Bắt đầu với tài khoản tài xế'}
              </button>
            )}
          </article>
          <article className="lx-role lx-role--owner lx-reveal" style={{ '--k': 2 }}>
            <img src="/images/3d/manager.webp" width="760" height="502" alt="" loading="lazy" decoding="async" />
            <h3>Dành cho quản lý trạm</h3>
            <p>Tài khoản do quản trị viên cấp. Theo dõi cổng, dừng phiên khi cần và xem báo cáo của trạm được giao.</p>
            {otherRole(['owner', 'admin']) ?? (
              <button type="button" className="lx-btn lx-btn--dark" onClick={() => go('/station-dashboard')}>
                {user ? 'Vào trang quản lý' : 'Đăng nhập quản lý'}
              </button>
            )}
          </article>
        </div>
      </div>
      <AuthGateModal open={gate} onClose={() => setGate(false)} />
    </section>
  );
}
