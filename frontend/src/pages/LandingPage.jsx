import { useEffect, useRef } from 'react';
import Header from '../components/landing/lx/Header';
import Hero from '../components/landing/lx/Hero';
import Dashboard from '../components/landing/lx/Dashboard';
import Journey from '../components/landing/lx/Journey';
import Fares from '../components/landing/lx/Fares';
import HoursRoles from '../components/landing/lx/HoursRoles';
import Footer from '../components/landing/lx/Footer';
import useLiveStations from '../components/landing/useLiveStations';
import '../components/landing/lx/landing.css';

export default function LandingPage() {
  // Bảng "Cổng sạc lúc này" dùng dữ liệu thật nếu backend trả về, không thì dùng số minh hoạ.
  const live = useLiveStations();
  const root = useRef(null);

  // base.css ép mọi animation còn 0,01ms khi máy bật "giảm chuyển động" (Windows tắt Animation effects),
  // trừ phần tử có class keep-motion. Landing cần motion nên gắn class đó cho mọi phần tử bên trong,
  // kể cả phần tử React vẽ lại sau này. Thị sai theo chuột và tản ra khi cuộn vẫn tắt trong landing.css.
  useEffect(() => {
    const el = root.current;
    if (!el || !window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    // Chỉ gắn cho phần tử thật sự có chuyển động (nhẹ hơn gắn toàn bộ cây).
    const SEL = [
      '.lx-hero__stage', '.lx-o', '.lx-o__float', '.lx-o img', '.lx-line > span', '.lx-hero__lead', '.lx-hero__cta',
      '.pc', '.pc *', '.lx-reveal', '.lx-head h2', '.lx-spark i', '.lx-wave path', '.lx-charge path', '.lx-charge circle',
      '.lx-ring__val', '.lx-stations li', '.lx-mk > span', '.lx-pinmk__pulse', '.lx-deco', '.lx-foot__word', '.lx-foot__cells i',
      '.lx-chart__line', '.lx-roll__strip', '.lx-card', '.lx-card--d', '.lx-btn', '.lx-wcard', '.lx-nav__bar', '.lx-kpi', '.lx-st', '.lx-role',
    ].map((x) => `${x}:not(.keep-motion)`).join(',');
    const tag = () => el.querySelectorAll(SEL).forEach((n) => n.classList.add('keep-motion'));
    tag();
    // Gộp nhiều thay đổi DOM vào một lần quét mỗi khung hình; bỏ qua thay đổi bên trong bản đồ
    // (Leaflet thêm/bớt ô bản đồ liên tục khi kéo, quét lại lúc đó gây giật).
    let raf = 0;
    const mo = new MutationObserver((list) => {
      if (raf || list.every((m) => m.target.closest?.('.leaflet-container'))) return;
      raf = requestAnimationFrame(() => { raf = 0; tag(); });
    });
    mo.observe(el, { subtree: true, childList: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);

  return (
    <div className="lx" ref={root}>
      <Header />
      <main id="main">
        <Hero live={live} />
        <Dashboard />
        <Journey />
        <Fares />
        <HoursRoles />
      </main>
      <Footer />
    </div>
  );
}
