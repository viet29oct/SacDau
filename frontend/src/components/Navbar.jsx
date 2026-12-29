import { useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { dashboardPathForRole, ROLE_LABEL } from '../utils/roleDashboard';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleRef = useRef(null);

  function handleLogout() {
    logout();
    navigate('/login');
  }

  const closeMenu = () => setMenuOpen(false);

  function handleKeyDown(e) {
    if (e.key !== 'Escape' || !menuOpen) return;
    closeMenu();
    toggleRef.current?.focus();
  }

  return (
    <header className="app-nav" onKeyDown={handleKeyDown}>
      <a className="skip" href="#main">
        Bỏ qua thanh điều hướng
      </a>
      <div className="container app-nav__bar">
        <Link to={dashboardPathForRole(user?.role)} className="wordmark" aria-label="SạcĐâu, trang của tôi">
          SạcĐâu
        </Link>

        <button
          ref={toggleRef}
          type="button"
          className="btn btn--sm app-nav__toggle"
          aria-expanded={menuOpen}
          aria-controls="app-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? 'Đóng menu' : 'Menu'}
        </button>

        <div id="app-menu" className="app-nav__menu" data-open={menuOpen}>
          <nav className="app-nav__links" aria-label="Chính">
            {/* Tài xế: tìm trạm, quét QR, sạc bằng ví */}
            {user?.role === 'driver' ? (
              <>
                <NavLink to="/driver-dashboard" className="app-nav__link" onClick={closeMenu}>
                  Trang của tôi
                </NavLink>
                <NavLink to="/stations" className="app-nav__link" onClick={closeMenu}>
                  Tìm trạm
                </NavLink>
                <NavLink to="/sac" className="app-nav__link" onClick={closeMenu}>
                  Sạc
                </NavLink>
                <NavLink to="/vi" className="app-nav__link" onClick={closeMenu}>
                  Ví
                </NavLink>
                <NavLink to="/lich-su" className="app-nav__link" onClick={closeMenu}>
                  Lịch sử
                </NavLink>
              </>
            ) : (
              <NavLink to="/stations" className="app-nav__link" onClick={closeMenu}>
                Bản đồ trạm
              </NavLink>
            )}
            {(user?.role === 'owner' || user?.role === 'admin') && (
              <NavLink to="/station-dashboard" className="app-nav__link" onClick={closeMenu}>
                {user?.role === 'admin' ? 'Vận hành trạm' : 'Quản lý trạm'}
              </NavLink>
            )}
            {user?.role === 'admin' && (
              <>
                <NavLink to="/admin/stations" className="app-nav__link" onClick={closeMenu}>
                  Trạm & cổng
                </NavLink>
                <NavLink to="/admin/users" className="app-nav__link" onClick={closeMenu}>
                  Tài khoản
                </NavLink>
              </>
            )}
            {(user?.role === 'owner' || user?.role === 'admin') && (
              <NavLink to="/reports" className="app-nav__link" onClick={closeMenu}>
                Báo cáo
              </NavLink>
            )}
          </nav>
          {user && (
            <div className="app-nav__user">
              <span className="pill">{ROLE_LABEL[user.role] ?? user.role}</span>
              <NavLink to="/tai-khoan" className="app-nav__link" aria-label={`${user.name}, tài khoản của tôi`} onClick={closeMenu}>
                {user.name}
              </NavLink>
              <button type="button" onClick={handleLogout} className="btn btn--sm">
                Đăng xuất
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
