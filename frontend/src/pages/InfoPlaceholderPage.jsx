import { Link } from 'react-router-dom';
import SiteBar from '../components/SiteBar';
import '../styles/ops.css';

export default function InfoPlaceholderPage({ title }) {
  return (
    <>
      <SiteBar />
      <main id="main" className="ops-notice">
        <div className="container">
          <div className="ops-notice__card">
            <span className="ops-notice__badge">SạcĐâu</span>
            <h1 className="ops-notice__title">{title}</h1>
            <p className="ops-notice__lead">Trang đang được xây dựng, quay lại sau nhé.</p>
            <div className="ops-actions ops-actions--start">
              <Link to="/" className="btn btn--primary">
                Về trang chủ
              </Link>
              <Link to="/stations" className="btn">
                Xem trạm sạc
              </Link>
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
