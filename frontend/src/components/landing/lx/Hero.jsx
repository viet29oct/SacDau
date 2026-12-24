import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import Mascot from '../../mascot/Mascot';
import useInView from './useInView';
import PortCard from './PortCard';

// Bố cục hero vẽ trên khung thiết kế 1400 × 860 (đơn vị px thiết kế), tâm ngang ở giữa.
// Toàn bộ khung co giãn theo một hệ số --z (theo cả rộng lẫn cao cửa sổ) nên tỉ lệ giữ nguyên ở mọi màn hình.
// x: lệch so với tâm, y: từ mép trên, w: rộng, r: góc nghiêng, d: độ sâu thị sai, back: vật thể lớp sau (mờ).
const OBJECTS = [
  { src: 'car', x: 150, y: 455, w: 580, r: -4, d: 12, amp: 10, dur: 7.4 },
  { src: 'plug', x: -700, y: 100, w: 470, r: -14, d: 26, amp: 22, dur: 8.2 },
  { src: 'battery', x: -690, y: 545, w: 320, r: 14, d: 16, amp: 16, dur: 6.6 },
  { src: 'pin', x: 205, y: 70, w: 135, r: -10, d: 30, amp: 24, dur: 6.0 },
  { src: 'ticket', x: 215, y: 330, w: 140, r: -18, d: 20, amp: 12, dur: 8.6 },
  { src: 'calendar', x: -360, y: 650, w: 90, r: -12, d: 8, amp: 10, dur: 9.5, back: true },
  { src: 'coin', x: -720, y: 660, w: 80, r: 18, d: 6, amp: 12, dur: 7.6, back: true },
  { src: 'clock', x: 590, y: 60, w: 84, r: 10, d: 6, amp: 10, dur: 9.2, back: true },
  // mascot pin bay cùng các vật thể
  { src: 'mascot', x: -555, y: 245, w: 265, r: -8, d: 22, amp: 18, dur: 6.8 },
];
const CARD = { x: 300, y: 140, w: 400, r: -4, d: 18, amp: 10, dur: 8.4 };
const H = 860;

function place(o, k) {
  return {
    '--x': o.x, '--y': o.y, '--w': o.w, '--r': `${o.r}deg`, '--d': o.d,
    '--amp': `${o.amp}px`, '--dur': `${o.dur}s`, '--k': k,
    // điểm xuất phát của hiệu ứng mở trang: tâm khung (chụm lại rồi bung ra)
    '--fx': -(o.x + o.w / 2), '--fy': H / 2 - o.y,
  };
}

export default function Hero({ live }) {
  const { user } = useAuth();
  const [ref, inView] = useInView({ once: false, rootMargin: '0px' });
  const stage = useRef(null);
  const [ready, setReady] = useState(false);

  // Hệ số co giãn của khung thiết kế.
  useEffect(() => {
    const el = stage.current;
    // vừa cả chiều ngang (khung rộng 1400) lẫn chiều cao cửa sổ, để màn hình đầu hiện trọn hero
    const fit = () => el.style.setProperty('--z', Math.min(1.1, window.innerWidth / 1400, (window.innerHeight - 24) / H).toFixed(4));
    fit();
    // Điện thoại: thanh địa chỉ co giãn khi cuộn làm đổi chiều cao cửa sổ -> bỏ qua đổi chỉ-chiều-cao nhỏ,
    // để vật thể không đổi cỡ theo con lăn
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === lastW && Math.abs(h - lastH) < 160) return;
      lastW = w;
      lastH = h;
      fit();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Chỉ chạy hiệu ứng mở trang khi ảnh đã giải mã xong (tối đa chờ 0,7 giây), để người xem thấy cả màn bung ra.
  useEffect(() => {
    const imgs = [...stage.current.querySelectorAll('img')];
    const done = Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => {}) : Promise.resolve())));
    const t = setTimeout(() => setReady(true), 700);
    done.then(() => setReady(true));
    return () => clearTimeout(t);
  }, []);

  // Thị sai theo chuột (bỏ khi người dùng chọn giảm chuyển động).
  useEffect(() => {
    const el = stage.current;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let raf = 0;
    function onMove(e) {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
        el.style.setProperty('--my', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
      });
    }
    el.addEventListener('pointermove', onMove);
    return () => {
      el.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section ref={ref} className={`lx-hero${inView ? '' : ' is-paused'}`} aria-labelledby="hero-title">
      <div ref={stage} className={`lx-hero__stage${ready ? ' is-ready' : ''}`}>
        {OBJECTS.map((o, i) => (
          <div key={o.src} className={`lx-o${o.back ? ' lx-o--back' : ''}`} style={place(o, i)} aria-hidden="true">
            <div className="lx-o__float">
              {o.src === 'mascot' ? (
                <Mascot pose="hero" />
              ) : (
                <img src={`/images/3d/${o.src}.webp`} alt="" decoding="async" fetchPriority={o.back ? 'low' : 'high'} />
              )}
            </div>
          </div>
        ))}

        <div className="lx-hero__copy">
          <h1 id="hero-title" className="lx-hero__title">
            <span className="lx-line l-em"><span>Sạc điện</span></span>
            <span className="lx-line l-g1"><span>đúng chỗ,</span></span>
            <span className="lx-line l-g2"><span>đúng giờ.</span></span>
          </h1>
          <p className="lx-hero__lead">
            Xem trạm nào còn cổng trống, nạp ví từ 20.000đ, quét mã QR trên trụ là sạc. Trả tiền theo đúng số kWh xe nhận được.
          </p>
          <div className="lx-hero__cta">
            {user ? (
              <Link to="/stations" className="lx-btn lx-btn--lime">Tìm trạm và sạc</Link>
            ) : (
              <>
                <a href="#ban-do" className="lx-btn lx-btn--lime">Xem trạm còn trống</a>
                <Link to="/register" className="lx-btn lx-btn--ghost">Đăng ký để sạc</Link>
              </>
            )}
          </div>
        </div>

        {/* Đứng sau tiêu đề trong DOM: dưới 60rem thẻ xếp ngay dưới hai nút (landing.css) */}
        <div className="lx-o lx-o--card" style={place(CARD, 8)}>
          <div className="lx-o__float">
            <PortCard live={live} />
          </div>
        </div>
      </div>
    </section>
  );
}
