import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import AuthGateModal from '../AuthGateModal';
import useInView from './useInView';

const OPEN = 6;
const CLOSE = 22;
const RULES = [
  ['Đặt trước', 'Tối đa 7 ngày'],
  ['Mỗi lượt', '15 phút đến 4 giờ'],
  ['Check-in', 'Lệch tối đa 15 phút'],
  ['Huỷ lịch', 'Trước 2 giờ thì hoàn cọc'],
  ['Công suất', 'Tối đa 22 kW mỗi cổng'],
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
  const open = h >= OPEN && h < CLOSE;
  const [x1, y1] = at(OPEN, 80);
  const [x2, y2] = at(CLOSE, 80);
  const [hx, hy] = at(h, 62);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return (
    <div className="lx-dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="80" className="lx-dial__track" />
        <path d={`M${x2},${y2} A80,80 0 0 1 ${x1},${y1}`} className="lx-dial__closed" />
        <path d={`M${x1},${y1} A80,80 0 1 1 ${x2},${y2}`} className="lx-dial__open" />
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
        <p className={`lx-now lx-now--${open ? 'open' : 'closed'}`}>
          <span className="lx-num">Bây giờ {hh}:{mm}</span>
          <b>{open ? `Đang mở cửa, đóng lúc ${CLOSE}:00` : `Đang đóng cửa, mở lại lúc ${OPEN}:00`}</b>
        </p>
        <ul className="lx-legend">
          <li><i className="is-open" />Mở cửa <b className="lx-num">6:00 – 22:00</b></li>
          <li><i className="is-closed" />Đóng cửa <b className="lx-num">22:00 – 6:00</b></li>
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

  return (
    <section ref={ref} className={`lx-sec lx-hr${inView ? ' is-in' : ''}`} aria-labelledby="hours-title">
      <div className="lx-wrap lx-hr__grid">
        <div className="lx-hours lx-reveal">
          <img className="lx-deco lx-deco--clock" src="/images/3d/clock.webp" width="760" height="709" alt="" loading="lazy" decoding="async" />
          <h2 id="hours-title">Mở cửa từ 6:00 đến 22:00.</h2>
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
            <p>Tìm trạm, đặt chỗ và theo dõi phiên sạc của bạn ở mọi trạm trong mạng lưới.</p>
            <button type="button" className="lx-btn lx-btn--dark" onClick={() => go('/driver-dashboard')}>
              {user ? 'Vào trang tài xế' : 'Bắt đầu với tài khoản tài xế'}
            </button>
          </article>
          <article className="lx-role lx-role--owner lx-reveal" style={{ '--k': 2 }}>
            <img src="/images/3d/manager.webp" width="760" height="502" alt="" loading="lazy" decoding="async" />
            <h3>Dành cho quản lý trạm</h3>
            <p>Tài khoản do quản trị viên cấp. Nhận check-in, theo dõi cổng và xem báo cáo của trạm được giao.</p>
            <button type="button" className="lx-btn lx-btn--dark" onClick={() => go('/station-dashboard')}>
              {user ? 'Vào trang quản lý' : 'Đăng nhập quản lý'}
            </button>
          </article>
        </div>
      </div>
      <AuthGateModal open={gate} onClose={() => setGate(false)} />
    </section>
  );
}
