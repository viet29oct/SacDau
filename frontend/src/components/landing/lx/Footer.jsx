import { Link } from 'react-router-dom';
import useInView from './useInView';

const COLS = [
  { title: 'Sản phẩm', links: [['Bản đồ trạm', '/#ban-do'], ['Cách hoạt động', '/#hanh-trinh'], ['Bảng giá', '/#bang-gia']] },
  { title: 'Tài khoản', links: [['Đăng nhập', '/login'], ['Đăng ký tài xế', '/register'], ['Tìm trạm', '/stations']] },
  { title: 'Thông tin', links: [['Giới thiệu', '/gioi-thieu'], ['Tin tức', '/tin-tuc'], ['Hỗ trợ', '/ho-tro']] },
];

export default function Footer() {
  const [ref, inView] = useInView();
  return (
    <footer ref={ref} className={`lx-foot${inView ? ' is-in' : ''}`}>
      <div className="lx-foot__card">
        <span className="lx-foot__cap" aria-hidden="true" />
        <span className="lx-foot__cells" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ '--i': i }} />)}
        </span>
        <span className="lx-foot__peek" aria-hidden="true">
          <img className="lx-mascot lx-mascot--foot" src="/images/mascot/landing/footer.webp" width="560" height="583" alt="" loading="lazy" decoding="async" />
        </span>
        <div className="lx-foot__cta">
          <h2>Biết trạm còn trống trước khi lăn bánh.</h2>
          <div className="lx-foot__actions">
            <Link to="/register" className="lx-btn lx-btn--lime">Tạo tài khoản tài xế</Link>
            <a href="/#ban-do" className="lx-btn lx-btn--line">Xem bản đồ trạm</a>
          </div>
        </div>
        <div className="lx-foot__mid">
          <p className="lx-foot__about">
            <span className="lx-brand lx-brand--light">SạcĐâu</span>
            Hệ thống tìm trạm và sạc xe điện bằng ví trả trước. Đồ án môn Ngôn ngữ kịch bản.
          </p>
          {COLS.map((c) => (
            <nav key={c.title} aria-label={c.title} className="lx-foot__col">
              <h3>{c.title}</h3>
              <ul>
                {c.links.map(([label, href]) => (
                  <li key={href}>{href.startsWith('/#') ? <a href={href}>{label}</a> : <Link to={href}>{label}</Link>}</li>
                ))}
              </ul>
            </nav>
          ))}
          <div className="lx-foot__col">
            <h3>Giờ phục vụ</h3>
            <ul>
              <li>Mọi trạm: 24/24</li>
              <li>Thanh toán qua VNPay</li>
            </ul>
          </div>
        </div>
        <p className="lx-foot__word" aria-hidden="true">SạcĐâu</p>
        <p className="lx-foot__copy">© {new Date().getFullYear()} SạcĐâu</p>
      </div>
    </footer>
  );
}
