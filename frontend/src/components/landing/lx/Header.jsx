import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { dashboardPathForRole } from '../../../utils/roleDashboard';

export default function Header() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled((window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) > 40);
    on();
    // capture: bắt cả trường hợp trình duyệt cuộn trên body thay vì window
    document.addEventListener('scroll', on, { passive: true, capture: true });
    return () => document.removeEventListener('scroll', on, { capture: true });
  }, []);
  return (
    <header className={`lx-nav${scrolled ? ' is-scrolled' : ''}`}>
      <a className="skip" href="#main">Bỏ qua thanh điều hướng</a>
      <div className="lx-nav__bar">
        <Link to="/" className="lx-brand" aria-label="SạcĐâu, trang chủ">
          SạcĐâu
        </Link>
        <nav className="lx-nav__links" aria-label="Chính">
          <a href="#ban-do">Bản đồ trạm</a>
          <a href="#hanh-trinh">Cách hoạt động</a>
          <a href="#bang-gia">Bảng giá</a>
        </nav>
        <div className="lx-nav__cta">
          {user ? (
            <button type="button" className="lx-btn lx-btn--dark" onClick={() => navigate(dashboardPathForRole(user.role))}>
              Vào trang của tôi
            </button>
          ) : (
            <>
              <Link to="/login" className="lx-nav__login">Đăng nhập</Link>
              <Link to="/register" className="lx-btn lx-btn--dark">Đăng ký</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
